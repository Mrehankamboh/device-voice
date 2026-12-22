import { Body, Controller, Delete, Get, Module, Param, Patch, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsISO8601, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { PrismaService } from "../prisma/prisma.service";

class ReminderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsISO8601()
  dueAt!: string;
}

class ReminderPatchDto {
  @IsOptional()
  @IsBoolean()
  done?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsISO8601()
  dueAt?: string;
}

@ApiTags("reminders")
@ApiBearerAuth()
@Controller("reminders")
class RemindersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.prisma.reminder.findMany({ where: { userId: user.id }, orderBy: { dueAt: "asc" } });
  }

  @Post()
  add(@CurrentUser() user: AuthUser, @Body() body: ReminderDto) {
    return this.prisma.reminder.create({ data: { userId: user.id, title: body.title, dueAt: new Date(body.dueAt) } });
  }

  @Patch(":id")
  async update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: ReminderPatchDto) {
    await this.prisma.reminder.updateMany({
      where: { id, userId: user.id },
      data: {
        ...(body.done === undefined ? {} : { done: body.done }),
        ...(body.title ? { title: body.title } : {}),
        ...(body.dueAt ? { dueAt: new Date(body.dueAt) } : {}),
      },
    });
    return this.prisma.reminder.findFirst({ where: { id, userId: user.id } });
  }

  @Delete(":id")
  async remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    await this.prisma.reminder.deleteMany({ where: { id, userId: user.id } });
    return { ok: true };
  }
}

@Module({ controllers: [RemindersController] })
export class RemindersModule {}
