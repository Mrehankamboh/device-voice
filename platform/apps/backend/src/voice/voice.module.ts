import { BadRequestException, Body, Controller, Get, HttpException, Module, Post, Query, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer } from "@nestjs/websockets";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import type { Server, Socket } from "socket.io";
import { AiModule } from "../ai/ai.module";
import { AiService } from "../ai/ai.service";
import { AuthModule } from "../auth/auth.module";
import { AuthService } from "../auth/auth.service";
import { LOCAL_ORIGINS } from "../common/cors";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { VoiceService, type MicState } from "./voice.service";

/** The longest reply the assistant saves is 4000 characters. */
export const MAX_SPEAK = 4000;
export const MAX_TURN = 400;

export class SpeakDto {
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_SPEAK)
  text!: string;
}

class MicDto {
  @IsIn(["granted", "denied", "prompt"])
  state!: MicState;
}

/** Socket messages are checked here with the same limits as POST /ai/turn (text up to 400 characters). */
export function readTurn(body: unknown): { text: string; conversationId?: string; confirmId?: string } | { error: string } {
  const value = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const text = typeof value.text === "string" ? value.text : "";
  if (!text.trim()) return { error: "Say or type something first." };
  if (text.length > MAX_TURN) return { error: `Keep a message under ${MAX_TURN} characters.` };
  const optional = (key: string) => {
    const item = value[key];
    if (item === undefined || item === null || item === "") return undefined;
    return typeof item === "string" && item.length <= 80 ? item : null;
  };
  const conversationId = optional("conversationId");
  const confirmId = optional("confirmId");
  if (conversationId === null || confirmId === null) return { error: "That message has a bad detail." };
  return { text, ...(conversationId ? { conversationId } : {}), ...(confirmId ? { confirmId } : {}) };
}

const MAX_TIMER = 2 ** 31 - 1;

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
export class VoiceGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly auth: AuthService,
    private readonly voice: VoiceService,
    private readonly ai: AiService,
  ) {}

  handleConnection(client: Socket) {
    const token = String(client.handshake.auth?.token ?? "");
    // Messages that arrive before this check finishes wait for it instead of being dropped.
    client.data.ready = this.auth.verifyWithExpiry(token).then(({ user, expiresAt }) => {
      client.data.user = user;
      client.data.expiry = setTimeout(() => {
        client.emit("auth:expired", { message: "Sign in again." });
        client.disconnect(true);
      }, Math.min(Math.max(0, expiresAt - Date.now()), MAX_TIMER));
      return user;
    }).catch(() => {
      client.disconnect(true);
      return null;
    });
  }

  handleDisconnect(client: Socket) {
    if (client.data.expiry) clearTimeout(client.data.expiry as NodeJS.Timeout);
  }

  private async userOf(client: Socket): Promise<AuthUser | null> {
    const ready = client.data.ready as Promise<AuthUser | null> | undefined;
    const user = ready ? await ready : (client.data.user as AuthUser | undefined) ?? null;
    return user && client.connected ? user : null;
  }

  @SubscribeMessage("voice:mic")
  async mic(@ConnectedSocket() client: Socket, @MessageBody() body: unknown) {
    const user = await this.userOf(client);
    if (!user) return;
    const state = (body as { state?: unknown } | null)?.state;
    if (state !== "granted" && state !== "denied" && state !== "prompt") return;
    client.emit("voice:state", this.voice.setMic(user.id, state));
  }

  @SubscribeMessage("voice:interrupt")
  async stop(@ConnectedSocket() client: Socket) {
    const user = await this.userOf(client);
    if (!user) return;
    client.emit("voice:state", this.voice.interrupt(user.id));
  }

  @SubscribeMessage("chat:turn")
  async turn(@ConnectedSocket() client: Socket, @MessageBody() body: unknown) {
    const user = await this.userOf(client);
    if (!user) return;
    const turn = readTurn(body);
    if ("error" in turn) {
      client.emit("chat:error", { message: turn.error });
      return;
    }
    const options = { channel: user.sid ?? `socket:${client.id}`, confirmId: turn.confirmId };
    let finished = false;
    try {
      for await (const event of this.ai.streamTurn(user.id, turn.text, turn.conversationId, options)) {
        if (event.type === "done") finished = true;
        client.emit(event.type === "token" ? "chat:token" : "chat:done", event.type === "token" ? { text: event.text } : event.result);
      }
    } catch {
      // fall through: the client always hears that the turn ended
    }
    if (!finished) {
      client.emit("chat:done", { conversationId: turn.conversationId ?? "", text: "The assistant could not finish that reply.", source: "unavailable" });
    }
  }
}

@Module({
  imports: [AuthModule, AiModule],
  controllers: [VoiceController],
  providers: [VoiceService, VoiceGateway],
})
export class VoiceModule {}
