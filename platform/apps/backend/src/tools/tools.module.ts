import { BadRequestException, Body, Controller, Delete, Get, Module, Param, Patch, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { ToolsService } from "./tools.service";

class NoteDto {
  @IsString()
  @MinLength(1)
  body!: string;
}

@ApiTags("notes")
@ApiBearerAuth()
@Controller("notes")
class NotesController {
  constructor(private readonly tools: ToolsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.tools.listNotes(user.id);
  }

  @Post()
  add(@CurrentUser() user: AuthUser, @Body() body: NoteDto) {
    return this.guard(() => this.tools.addNote(user.id, body.body));
  }

  @Patch(":id")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: NoteDto) {
    return this.guard(() => this.tools.updateNote(user.id, id, body.body));
  }

  @Delete(":id")
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.tools.deleteNote(user.id, id);
  }

  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : "That note was not saved.");
    }
  }
}

@Module({
  controllers: [NotesController],
  providers: [ToolsService],
  exports: [ToolsService],
})
export class ToolsModule {}
