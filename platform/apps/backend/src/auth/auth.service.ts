import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { hashPassword, verifyPassword } from "./password";
import { ACCESS_SECONDS, hashToken, readAccess, readRefresh, signAccess, signRefresh, type AuthUser } from "./token";

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  private secret(): string {
    const secret = process.env.SESSION_SECRET;
    if (!secret || secret.length < 16) throw new UnauthorizedException("SESSION_SECRET is missing on the server.");
    return secret;
  }

  async register(input: { email: string; name: string; password: string }) {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new ConflictException("An account with that email already exists.");
    const user = await this.prisma.user.create({
      data: {
        email: input.email,
        name: input.name,
        passwordHash: hashPassword(input.password),
        settings: { create: {} },
      },
    });
    return this.session(user);
  }

  async login(input: { email: string; password: string }) {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new UnauthorizedException("Email or password is wrong.");
    }
    return this.session(user);
  }

  async refresh(refreshToken: string) {
    let userId = "";
    try {
      userId = readRefresh(refreshToken, this.secret()).userId;
    } catch {
      throw new UnauthorizedException("Sign in again.");
    }
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) } });
    if (!row || row.userId !== userId || row.expiresAt.getTime() < Date.now()) {
      await this.prisma.refreshToken.deleteMany({ where: { userId } });
      throw new UnauthorizedException("Sign in again.");
    }
    await this.prisma.refreshToken.delete({ where: { id: row.id } });
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException("Sign in again.");
    return this.session(user);
  }

  async verify(token: string): Promise<AuthUser> {
    let auth: AuthUser;
    try {
      auth = readAccess(token, this.secret());
    } catch {
      throw new UnauthorizedException("Sign in again.");
    }
    const user = await this.prisma.user.findUnique({ where: { id: auth.id } });
    if (!user) throw new UnauthorizedException("Sign in again.");
    return { id: user.id, email: user.email };
  }

  async deleteAccount(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedException("Email or password is wrong.");
    }
    await this.prisma.user.delete({ where: { id: userId } });
    return { ok: true };
  }

  private async session(user: { id: string; email: string; name: string }) {
    const auth = { id: user.id, email: user.email };
    const secret = this.secret();
    const refresh = signRefresh(user.id, secret);
    await this.prisma.refreshToken.create({ data: { userId: user.id, tokenHash: refresh.hash, expiresAt: refresh.expiresAt } });
    return {
      token: signAccess(auth, secret),
      refreshToken: refresh.token,
      expiresIn: ACCESS_SECONDS,
      user: { ...auth, name: user.name },
    };
  }
}
