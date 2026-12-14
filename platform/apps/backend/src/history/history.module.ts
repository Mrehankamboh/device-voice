import { Controller, Delete, Get, Module, Param, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { PrismaService } from "../prisma/prisma.service";

@ApiTags("history")
@ApiBearerAuth()
@Controller("history")
class HistoryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query("q") q?: string) {
    const query = (q || "").trim().slice(0, 80);
    return this.prisma.conversation.findMany({
      where: {
        userId: user.id,
        ...(query ? { OR: [{ title: { contains: query, mode: "insensitive" } }, { messages: { some: { text: { contains: query, mode: "insensitive" } } } }] } : {}),
      },
      orderBy: { createdAt: "desc" },
      include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } },
    });
  }

  @Get(":id")
  one(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.prisma.conversation.findFirst({
      where: { id, userId: user.id },
      include: { messages: { orderBy: { createdAt: "asc" } } },
    });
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
