import { BadRequestException, Body, Controller, Delete, Get, Module, Param, Patch, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { PrismaService } from "../prisma/prisma.service";
import { containsSecret } from "../tools/catalog";

class MemoryDto {
  @IsString()
  @MinLength(1)
  note!: string;
}

@ApiTags("memory")
@ApiBearerAuth()
@Controller("memory")
class MemoryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.prisma.userMemory.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } });
  }

  @Post()
  add(@CurrentUser() user: AuthUser, @Body() body: MemoryDto) {
    if (containsSecret(body.note)) throw new BadRequestException("I will not save passwords or sign-in secrets.");
    return this.prisma.userMemory.create({ data: { userId: user.id, note: body.note } });
  }

  @Patch(":id")
  async update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: MemoryDto) {
    if (containsSecret(body.note)) throw new BadRequestException("I will not save passwords or sign-in secrets.");
    await this.prisma.userMemory.updateMany({ where: { id, userId: user.id }, data: { note: body.note } });
    return this.prisma.userMemory.findFirst({ where: { id, userId: user.id } });
  }

  @Delete(":id")
  async remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    await this.prisma.userMemory.deleteMany({ where: { id, userId: user.id } });
    return { ok: true };
  }
}

@Module({ controllers: [MemoryController] })
export class MemoryModule {}
