import { Body, Controller, Module, Post, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { ToolsModule } from "../tools/tools.module";
import { AiService } from "./ai.service";

export class TurnDto {
  @IsString()
  @MinLength(1)
  @MaxLength(400)
  text!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  conversationId?: string;

  /** Optional: the confirm.id from the turn that asked "Allow this action?". Sent with "yes" or "no". */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  confirmId?: string;
}

@ApiTags("ai")
@ApiBearerAuth()
@Controller("ai")
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Post("turn")
  turn(@CurrentUser() user: AuthUser, @Body() body: TurnDto) {
    return this.ai.turn(user.id, body.text, body.conversationId, { channel: user.sid, confirmId: body.confirmId });
  }

  @Post("stream")
  async stream(@CurrentUser() user: AuthUser, @Body() body: TurnDto, @Res() response: { setHeader: (name: string, value: string) => void; write: (chunk: string) => void; end: () => void }) {
    response.setHeader("content-type", "text/event-stream");
    response.setHeader("cache-control", "no-cache");
    try {
      for await (const event of this.ai.streamTurn(user.id, body.text, body.conversationId, { channel: user.sid, confirmId: body.confirmId })) {
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    } catch {
      response.write(`data: ${JSON.stringify({ type: "done", result: { text: "The assistant could not finish that reply.", source: "unavailable" } })}\n\n`);
    }
    response.end();
  }
}

@Module({
  imports: [ToolsModule],
  controllers: [AiController],
  providers: [AiService],
  exports: [AiService],
})
export class AiModule {}
