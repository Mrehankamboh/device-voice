import { randomUUID } from "crypto";
import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { hashPassword, verifyPassword } from "./password";
import { sessionSecretProblem } from "./secret";
import { accessExpiry, ACCESS_SECONDS, hashToken, readAccess, readRefresh, signAccess, signRefresh, type AuthUser } from "./token";

export function normalizeEmail(email: string): string {
  return String(email ?? "").trim().toLowerCase();
}

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  private secret(): string {
    const secret = process.env.SESSION_SECRET;
    if (sessionSecretProblem(secret)) throw new UnauthorizedException("SESSION_SECRET is missing or too weak on the server.");
    return secret as string;
  }

  /** Exact match first, then a case-insensitive match so accounts made before emails were lowercased still sign in. */
  private async findByEmail(email: string) {
    const exact = await this.prisma.user.findUnique({ where: { email } });
    if (exact) return exact;
    return this.prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, orderBy: { createdAt: "asc" } });
  }

  async register(input: { email: string; name: string; password: string }) {
    const email = normalizeEmail(input.email);
    const existing = await this.findByEmail(email);
    if (existing) throw new ConflictException("An account with that email already exists.");
    const user = await this.prisma.user.create({
      data: {
        email,
        name: input.name,
        passwordHash: hashPassword(input.password),
        settings: { create: {} },
      },
    });
    return this.session(user);
  }

  async login(input: { email: string; password: string }) {
    const user = await this.findByEmail(normalizeEmail(input.email));
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new UnauthorizedException("Email or password is wrong.");
    }
    return this.session(user);
  }

  async refresh(refreshToken: string) {
    let userId = "";
    let sid: string | undefined;
    try {
      ({ userId, sid } = readRefresh(refreshToken, this.secret()));
    } catch {
      throw new UnauthorizedException("Sign in again.");
    }
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) } });
    if (!row || row.userId !== userId || row.expiresAt.getTime() < Date.now()) {
      // A reused or unknown refresh token may be stolen, so every session for this user ends.
      await this.prisma.refreshToken.deleteMany({ where: { userId } });
      throw new UnauthorizedException("Sign in again.");
    }
    // deleteMany never throws when a parallel refresh already used this token; the count says who won.
    const used = await this.prisma.refreshToken.deleteMany({ where: { id: row.id } });
    if (used.count === 0) throw new UnauthorizedException("Sign in again.");
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException("Sign in again.");
    return this.session(user, sid);
  }

  async logout(refreshToken: string) {
    await this.prisma.refreshToken.deleteMany({ where: { tokenHash: hashToken(refreshToken) } });
    return { ok: true };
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
    return { id: user.id, email: user.email, ...(auth.sid ? { sid: auth.sid } : {}) };
  }

  /** Like verify, and also says when the access token expires, so a socket can be closed then. */
  async verifyWithExpiry(token: string): Promise<{ user: AuthUser; expiresAt: number }> {
    const user = await this.verify(token);
    return { user, expiresAt: accessExpiry(token, this.secret()) };
  }

  async deleteAccount(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedException("Email or password is wrong.");
    }
    await this.prisma.user.delete({ where: { id: userId } });
    return { ok: true };
  }

  private async session(user: { id: string; email: string; name: string }, sid: string = randomUUID()) {
    const auth = { id: user.id, email: user.email };
    const secret = this.secret();
    const refresh = signRefresh(user.id, secret, Date.now(), sid);
    await this.prisma.refreshToken.create({ data: { userId: user.id, tokenHash: refresh.hash, expiresAt: refresh.expiresAt } });
    return {
      token: signAccess({ ...auth, sid }, secret),
      refreshToken: refresh.token,
      expiresIn: ACCESS_SECONDS,
      user: { ...auth, name: user.name },
    };
  }
}
