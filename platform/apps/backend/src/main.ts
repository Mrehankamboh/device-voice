import "reflect-metadata";
import type { INestApplicationContext } from "@nestjs/common";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { IoAdapter } from "@nestjs/platform-socket.io";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import type { ServerOptions } from "socket.io";
import { AppModule } from "./app.module";
import { sessionSecretProblem } from "./auth/secret";
import { allowedOrigin, extraOrigins } from "./common/cors";
import { allowedHosts, HOST_REFUSED_MESSAGE, hostAllowed } from "./common/host-guard";
import { HttpExceptionFilter } from "./common/http-exception.filter";
import { allow, allowApi, AUTH_GLOBAL_CAP, TOO_MANY_MESSAGE } from "./common/rate-limit";

type Req = { ip?: string; path?: string; headers: Record<string, string | string[] | undefined> };
type Res = { status: (code: number) => { json: (body: unknown) => void } };

/** Socket.io handles its own handshake outside Express, so the Host check is repeated here. */
class LocalIoAdapter extends IoAdapter {
  constructor(app: INestApplicationContext, private readonly hosts: Set<string>) {
    super(app);
  }

  createIOServer(port: number, options?: ServerOptions) {
    return super.createIOServer(port, {
      ...options,
      allowRequest: (req, callback) => callback(null, hostAllowed(req.headers.host, this.hosts)),
    } as ServerOptions);
  }
}

export function listenPort(): number {
  return Number(process.env.PORT ?? 3040);
}

export async function createApp() {
  const app = await NestFactory.create(AppModule);
  const hosts = allowedHosts(listenPort());
  app.useWebSocketAdapter(new LocalIoAdapter(app, hosts));
  app.use((req: Req, res: Res, next: () => void) => {
    const host = req.headers.host;
    if (!hostAllowed(typeof host === "string" ? host : undefined, hosts)) {
      res.status(403).json({ statusCode: 403, message: HOST_REFUSED_MESSAGE });
      return;
    }
    next();
  });
  const origins = extraOrigins(process.env.CORS_ORIGINS);
  app.enableCors({
    origin: (origin, callback) => callback(null, allowedOrigin(origin, origins)),
  });
  app.use((req: Req, res: Res, next: () => void) => {
    // Auth routes are limited per account inside AuthController; this is only a raw flood cap.
    const auth = (req.path || "").startsWith("/auth/");
    const authorization = req.headers.authorization;
    const ok = auth
      ? allow(`auth-raw:${req.ip || "local"}`, AUTH_GLOBAL_CAP * 2, 60_000)
      : allowApi(typeof authorization === "string" ? authorization : undefined, req.ip);
    if (!ok) {
      res.status(429).json({ statusCode: 429, message: TOO_MANY_MESSAGE });
      return;
    }
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());
  const config = new DocumentBuilder()
    .setTitle("Voice API")
    .setDescription("Local backend. The Gemini key stays on this server. Only free-tier models are called.")
    .setVersion("0.2.0")
    .addBearerAuth()
    .build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, config));
  return app;
}

async function bootstrap() {
  // AppModule's ConfigModule has already copied .env into process.env when this file was imported.
  const problem = sessionSecretProblem(process.env.SESSION_SECRET);
  if (problem) {
    console.error(`The Voice API did not start. ${problem}`);
    process.exit(1);
  }
  const app = await createApp();
  // Bound to this computer only. A phone on Wi-Fi cannot reach it; use the Android emulator (10.0.2.2) or a tunnel you control.
  await app.listen(listenPort(), "127.0.0.1");
}

if (require.main === module) {
  void bootstrap();
}
