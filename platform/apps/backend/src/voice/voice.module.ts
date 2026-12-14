import { BadRequestException, Body, Controller, Get, HttpException, Module, Post, Query, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from "@nestjs/websockets";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MinLength } from "class-validator";
import type { Server, Socket } from "socket.io";
import { AiModule } from "../ai/ai.module";
import { AiService } from "../ai/ai.service";
import { AuthModule } from "../auth/auth.module";
import { AuthService } from "../auth/auth.service";
import { LOCAL_ORIGINS } from "../common/cors";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { VoiceService, type MicState } from "./voice.service";

class SpeakDto {
  @IsString()
  @MinLength(1)
  text!: string;
}

class MicDto {
  @IsIn(["granted", "denied", "prompt"])
  state!: MicState;
}

class TurnDto {
  @IsString()
  @MinLength(1)
  text!: string;

  @IsOptional()
  @IsString()
  conversationId?: string;
}

@ApiTags("voice")
@ApiBearerAuth()
@Controller("voice")
class VoiceController {
  constructor(private readonly voice: VoiceService) {}

  @Get("status")
  status(@CurrentUser() user: AuthUser) {
    return this.voice.status(user.id);
  }

  @Post("microphone")
  mic(@CurrentUser() user: AuthUser, @Body() body: MicDto) {
    return this.voice.setMic(user.id, body.state);
  }

  @Post("transcribe")
  @UseInterceptors(FileInterceptor("audio", { limits: { fileSize: 8 * 1024 * 1024 } }))
  transcribe(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Query("language") language = "auto",
  ) {
    if (!file?.buffer?.length) throw new BadRequestException("Attach a wav file in the audio field.");
    return this.voice.transcribe(user.id, file.buffer, language);
  }

  @Post("speak")
  async speak(@CurrentUser() user: AuthUser, @Body() body: SpeakDto, @Res() response: { setHeader: (name: string, value: string) => void; send: (body: Buffer) => void; status: (code: number) => { json: (body: unknown) => void } }) {
    try {
      const audio = await this.voice.speak(user.id, body.text);
      response.setHeader("content-type", "audio/wav");
      response.send(audio);
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : 500;
      const message = error instanceof HttpException ? error.message : "Piper could not speak that reply.";
      response.status(status).json({ statusCode: status, message });
    }
  }

  @Post("interrupt")
  interrupt(@CurrentUser() user: AuthUser) {
    return this.voice.interrupt(user.id);
  }
}

@WebSocketGateway({ cors: { origin: LOCAL_ORIGINS } })
class VoiceGateway {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly auth: AuthService,
    private readonly voice: VoiceService,
    private readonly ai: AiService,
  ) {}

  handleConnection(client: Socket) {
    const token = String(client.handshake.auth?.token ?? "");
    void this.auth.verify(token).then((user) => {
      client.data.user = user;
    }).catch(() => client.disconnect());
  }

  @SubscribeMessage("voice:mic")
  mic(@ConnectedSocket() client: Socket, @MessageBody() body: MicDto) {
    const user = client.data.user as AuthUser | undefined;
    if (!user) return;
    client.emit("voice:state", this.voice.setMic(user.id, body.state));
  }

  @SubscribeMessage("voice:interrupt")
  stop(@ConnectedSocket() client: Socket) {
    const user = client.data.user as AuthUser | undefined;
    if (!user) return;
    client.emit("voice:state", this.voice.interrupt(user.id));
  }

  @SubscribeMessage("chat:turn")
  async turn(@ConnectedSocket() client: Socket, @MessageBody() body: TurnDto) {
    const user = client.data.user as AuthUser | undefined;
    if (!user || !body?.text) return;
    for await (const event of this.ai.streamTurn(user.id, body.text, body.conversationId)) {
      client.emit(event.type === "token" ? "chat:token" : "chat:done", event.type === "token" ? { text: event.text } : event.result);
    }
  }
}

@Module({
  imports: [AuthModule, AiModule],
  controllers: [VoiceController],
  providers: [VoiceService, VoiceGateway],
})
export class VoiceModule {}
