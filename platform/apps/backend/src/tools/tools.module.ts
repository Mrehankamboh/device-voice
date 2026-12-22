import { BadRequestException, Body, Controller, Delete, Get, Module, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";
import { CurrentUser } from "../common/current-user";
import type { AuthUser } from "../auth/token";
import { ToolsService } from "./tools.service";

export class NoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  body!: string;
}

@ApiTags("notes")
@ApiBearerAuth()
@Controller("notes")
class NotesController {
  constructor(private readonly tools: ToolsService) {}

  @Get()
  @ApiQuery({ name: "limit", required: false, description: "Page size, 1 to 100. Leave out for every note." })
  @ApiQuery({ name: "cursor", required: false, description: "Id of the last note of the previous page." })
  list(@CurrentUser() user: AuthUser, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    return this.tools.listNotes(user.id, { limit, cursor });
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
