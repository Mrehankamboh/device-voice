import { BadRequestException, Body, Controller, Delete, Get, Module, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { pageArgs } from "../common/pagination";
import { PrismaService } from "../prisma/prisma.service";
import { containsSecret } from "../tools/catalog";

export class MemoryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  note!: string;
}

@ApiTags("memory")
@ApiBearerAuth()
@Controller("memory")
class MemoryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiQuery({ name: "limit", required: false, description: "Page size, 1 to 100. Leave out for every memory." })
  @ApiQuery({ name: "cursor", required: false, description: "Id of the last memory of the previous page." })
  list(@CurrentUser() user: AuthUser, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    return this.prisma.userMemory.findMany({ where: { userId: user.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], ...pageArgs({ limit, cursor }) });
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
