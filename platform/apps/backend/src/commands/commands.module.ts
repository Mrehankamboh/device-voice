import { Body, Controller, Module, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";
import { parseCommand } from "./commands.service";

class ParseDto {
  @IsString()
  @MinLength(1)
  text!: string;
}

@ApiTags("commands")
@ApiBearerAuth()
@Controller("commands")
class CommandsController {
  @Post("parse")
  parse(@Body() body: ParseDto) {
    const command = parseCommand(body.text);
    return command ? { matched: true, say: command.say, executed: false } : { matched: false, executed: false };
  }
}

@Module({ controllers: [CommandsController] })
export class CommandsModule {}
