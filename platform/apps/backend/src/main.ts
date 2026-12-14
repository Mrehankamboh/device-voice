import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { IoAdapter } from "@nestjs/platform-socket.io";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { allowedOrigin, extraOrigins } from "./common/cors";
import { HttpExceptionFilter } from "./common/http-exception.filter";
import { allow } from "./common/rate-limit";

export async function createApp() {
  const app = await NestFactory.create(AppModule);
  app.useWebSocketAdapter(new IoAdapter(app));
  const origins = extraOrigins(process.env.CORS_ORIGINS);
  app.enableCors({
    origin: (origin, callback) => callback(null, allowedOrigin(origin, origins)),
  });
  app.use((req: { ip?: string; path?: string }, res: { status: (code: number) => { json: (body: unknown) => void } }, next: () => void) => {
    const key = `${req.ip || "local"}:${(req.path || "").startsWith("/auth/") ? "auth" : "api"}`;
    const limit = key.endsWith("auth") ? 8 : 120;
    if (!allow(key, limit, 60_000)) {
      res.status(429).json({ statusCode: 429, message: "Too many requests. Wait a minute and try again." });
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
  const app = await createApp();
  const port = Number(process.env.PORT ?? 3040);
  await app.listen(port, "127.0.0.1");
}

if (require.main === module) {
  void bootstrap();
}
