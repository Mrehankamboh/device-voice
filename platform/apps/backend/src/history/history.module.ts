import { Body, Controller, Delete, Get, Module, Param, Post, Query } from "@nestjs/common";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { ApiBearerAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { pageArgs } from "../common/pagination";
import { PrismaService } from "../prisma/prisma.service";

class NoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(400)
  userText!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(400)
  assistantText!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  conversationId?: string;
}

@ApiTags("history")
@ApiBearerAuth()
@Controller("history")
class HistoryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiQuery({ name: "q", required: false })
  @ApiQuery({ name: "limit", required: false, description: "Page size, 1 to 100. Leave out for every conversation." })
  @ApiQuery({ name: "cursor", required: false, description: "Id of the last conversation of the previous page." })
  list(@CurrentUser() user: AuthUser, @Query("q") q?: string, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    const query = (q || "").trim().slice(0, 80);
    return this.prisma.conversation.findMany({
      where: {
        userId: user.id,
        ...(query ? { OR: [{ title: { contains: query, mode: "insensitive" } }, { messages: { some: { text: { contains: query, mode: "insensitive" } } } }] } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } },
      ...pageArgs({ limit, cursor }),
    });
  }

  @Get(":id")
  one(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.prisma.conversation.findFirst({
      where: { id, userId: user.id },
      include: { messages: { orderBy: { createdAt: "asc" } } },
    });
  }

  @Post("note")
  async note(@CurrentUser() user: AuthUser, @Body() body: NoteDto) {
    const userText = body.userText.trim();
    const assistantText = body.assistantText.trim();
    const requested = body.conversationId && /^[A-Za-z0-9-]{8,80}$/.test(body.conversationId) ? body.conversationId : "";
    const existing = requested
      ? await this.prisma.conversation.findFirst({ where: { id: requested, userId: user.id } })
      : null;
    const conversation = existing || await this.prisma.conversation.create({ data: { userId: user.id, title: userText.slice(0, 48) || "Conversation" } });
    await this.prisma.message.create({ data: { role: "user", text: userText, conversationId: conversation.id } });
    await this.prisma.message.create({ data: { role: "assistant", text: assistantText, conversationId: conversation.id } });
    return { conversationId: conversation.id };
  }

  @Delete()
  async clear(@CurrentUser() user: AuthUser) {
    await this.prisma.conversation.deleteMany({ where: { userId: user.id } });
    return { ok: true };
  }

  @Delete(":id")
  async remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    await this.prisma.conversation.deleteMany({ where: { id, userId: user.id } });
    return { ok: true };
  }
}

@Module({ controllers: [HistoryController] })
export class HistoryModule {}
