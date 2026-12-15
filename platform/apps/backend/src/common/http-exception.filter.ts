import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from "@nestjs/common";

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== "http") return;
    const response = host.switchToHttp().getResponse();
    if (!(exception instanceof HttpException)) {
      const detail = exception instanceof Error ? exception.message.split("\n")[0] : "error";
      console.error(detail.replace(/postgres(?:ql)?:\/\/\S+/gi, "[db]").replace(/AIza[\w-]+/g, "[redacted]").replace(/AQ\.[\w-]{10,}/g, "[redacted]").replace(/Bearer\s+\S+/gi, "Bearer [redacted]"));
    }
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const raw = exception instanceof HttpException ? exception.getResponse() : "Something went wrong.";
    const message = typeof raw === "string" ? raw : (raw as { message?: string | string[] }).message ?? "Something went wrong.";
    const text = Array.isArray(message) ? message.join(" ") : String(message);
    response.status(status).json({
      statusCode: status,
      message: text.replace(/AIza[\w-]+/g, "[redacted]").replace(/AQ\.[\w-]{10,}/g, "[redacted]").replace(/postgres(?:ql)?:\/\/\S+/gi, "[db]"),
    });
  }
}
