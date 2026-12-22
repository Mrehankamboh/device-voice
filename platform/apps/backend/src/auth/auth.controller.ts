import { Body, Controller, HttpException, HttpStatus, Ip, Module, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsEmail, IsString, MaxLength, MinLength } from "class-validator";
import { Public } from "../common/public";
import { allowAuth, TOO_MANY_MESSAGE } from "../common/rate-limit";
import { AuthService, normalizeEmail } from "./auth.service";

/** New passwords need at least this many characters. Existing shorter passwords still sign in. */
export const MIN_NEW_PASSWORD = 8;

const lowerEmail = ({ value }: { value: unknown }) => (typeof value === "string" ? normalizeEmail(value) : value);

export class RegisterDto {
  @Transform(lowerEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @IsString()
  @MinLength(MIN_NEW_PASSWORD, { message: `Use a password with at least ${MIN_NEW_PASSWORD} characters.` })
  @MaxLength(200)
  password!: string;
}

class RefreshDto {
  @IsString()
  @MinLength(20)
  @MaxLength(2000)
  refreshToken!: string;
}

export class LoginDto {
  @Transform(lowerEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  // Kept at 4 so accounts made before the 8-character rule (such as the local demo account) still sign in.
  @IsString()
  @MinLength(4)
  @MaxLength(200)
  password!: string;
}

function limit(route: string, identity: string, ip: string) {
  if (!allowAuth(route, identity, ip)) throw new HttpException(TOO_MANY_MESSAGE, HttpStatus.TOO_MANY_REQUESTS);
}

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post("register")
  register(@Body() body: RegisterDto, @Ip() ip: string) {
    limit("register", body.email, ip);
    return this.auth.register(body);
  }

  @Public()
  @Post("login")
  login(@Body() body: LoginDto, @Ip() ip: string) {
    limit("login", body.email, ip);
    return this.auth.login(body);
  }

  @Public()
  @Post("refresh")
  refresh(@Body() body: RefreshDto, @Ip() ip: string) {
    limit("refresh", body.refreshToken, ip);
    return this.auth.refresh(body.refreshToken);
  }

  /** Revokes the refresh token in the body. Always answers ok so it cannot be used to probe tokens. */
  @Public()
  @Post("logout")
  logout(@Body() body: RefreshDto, @Ip() ip: string) {
    limit("logout", body.refreshToken, ip);
    return this.auth.logout(body.refreshToken);
  }
}

@Module({
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
