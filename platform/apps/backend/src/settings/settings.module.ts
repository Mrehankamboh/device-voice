import { BadRequestException, Body, Controller, Get, Module, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { PrismaService } from "../prisma/prisma.service";
import { assertFreeModel, PAID_MODEL_MESSAGE } from "../ai/gemini.config";
import { FREE_TIER_NOTICE } from "../ai/privacy";

class SettingsDto {
  @IsOptional()
  @IsIn(["light", "dark"])
  theme?: "light" | "dark";

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  voiceName?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(8)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  model?: string;

  @IsOptional()
  @IsBoolean()
  sharePrompts?: boolean;
}

@ApiTags("settings")
@ApiBearerAuth()
@Controller("settings")
class SettingsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async get(@CurrentUser() user: AuthUser) {
    const row = await this.prisma.userSettings.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id } });
    return { ...row, geminiNotice: FREE_TIER_NOTICE };
  }

  @Put()
  async update(@CurrentUser() user: AuthUser, @Body() body: SettingsDto) {
    if (body.model) {
      try {
        body.model = assertFreeModel(body.model);
      } catch {
        throw new BadRequestException(PAID_MODEL_MESSAGE);
      }
    }
    if (body.language && !["auto", "en", "ur", "hi"].includes(body.language)) {
      throw new BadRequestException("Language must be auto, en, ur, or hi.");
    }
    await this.get(user);
    return this.prisma.userSettings.update({ where: { userId: user.id }, data: body });
  }
}

@Module({ controllers: [SettingsController] })
export class SettingsModule {}
