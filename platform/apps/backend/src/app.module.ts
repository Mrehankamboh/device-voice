import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ConfigModule } from "@nestjs/config";
import { AiModule } from "./ai/ai.module";
import { AuthModule } from "./auth/auth.module";
import { AuthGuard } from "./common/auth.guard";
import { CommandsModule } from "./commands/commands.module";
import { HealthController } from "./health.controller";
import { HistoryModule } from "./history/history.module";
import { MemoryModule } from "./memory/memory.module";
import { PrismaModule } from "./prisma/prisma.module";
import { RemindersModule } from "./reminders/reminders.module";
import { SettingsModule } from "./settings/settings.module";
import { ToolsModule } from "./tools/tools.module";
import { UsersModule } from "./users/users.module";
import { VoiceModule } from "./voice/voice.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    UsersModule,
    AiModule,
    VoiceModule,
    CommandsModule,
    MemoryModule,
    RemindersModule,
    SettingsModule,
    HistoryModule,
    ToolsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
