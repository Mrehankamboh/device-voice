import { Body, Controller, Delete, Get, Module, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsString, IsIn, MaxLength, MinLength } from "class-validator";
import { AuthModule } from "../auth/auth.module";
import { AuthService } from "../auth/auth.service";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { PrismaService } from "../prisma/prisma.service";

class DeviceDto {
  @IsIn(["windows", "android", "ios"])
  platform!: "windows" | "android" | "ios";

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;
}

class ProfileDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;
}

class DeleteAccountDto {
  @IsString()
  @MinLength(4)
  @MaxLength(200)
  password!: string;
}

@ApiTags("users")
@ApiBearerAuth()
@Controller()
class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  @Get("users/me")
  async me(@CurrentUser() user: AuthUser) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id } });
    return row ? { id: row.id, name: row.name, email: row.email } : null;
  }

  @Post("users/me")
  async rename(@CurrentUser() user: AuthUser, @Body() body: ProfileDto) {
    const row = await this.prisma.user.update({ where: { id: user.id }, data: { name: body.name } });
    return { id: row.id, name: row.name, email: row.email };
  }

  @Delete("users/me")
  remove(@CurrentUser() user: AuthUser, @Body() body: DeleteAccountDto) {
    return this.auth.deleteAccount(user.id, body.password);
  }

  @Get("devices")
  devices(@CurrentUser() user: AuthUser) {
    return this.prisma.device.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } });
  }

  @Post("devices")
  addDevice(@CurrentUser() user: AuthUser, @Body() body: DeviceDto) {
    return this.prisma.device.create({ data: { userId: user.id, platform: body.platform, name: body.name } });
  }
}

@Module({ imports: [AuthModule], controllers: [UsersController] })
export class UsersModule {}
