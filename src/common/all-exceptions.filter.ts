import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const prismaCode = this.prismaCode(exception);
    const statusCode = this.statusCode(exception, prismaCode);
    const exceptionResponse =
      exception instanceof HttpException ? exception.getResponse() : undefined;
    const responseRecord =
      typeof exceptionResponse === 'object' && exceptionResponse !== null
        ? (exceptionResponse as Record<string, unknown>)
        : undefined;
    const validationErrors = Array.isArray(responseRecord?.message)
      ? responseRecord.message.map(String)
      : [];
    const message =
      typeof responseRecord?.message === 'string'
        ? responseRecord.message
        : this.prismaMessage(prismaCode) ??
          (statusCode === HttpStatus.INTERNAL_SERVER_ERROR
            ? 'Internal server error'
            : 'Request failed');

    response.status(statusCode).json({ statusCode, message, errors: validationErrors });
  }

  private prismaCode(exception: unknown): string | undefined {
    if (
      typeof exception === 'object' &&
      exception !== null &&
      'code' in exception &&
      typeof exception.code === 'string' &&
      /^P\d{4}$/.test(exception.code)
    ) {
      return exception.code;
    }
    return undefined;
  }

  private statusCode(exception: unknown, prismaCode?: string): number {
    if (exception instanceof HttpException) {
      return exception.getStatus();
    }
    if (prismaCode === 'P2002') {
      return HttpStatus.CONFLICT;
    }
    if (prismaCode === 'P2003') {
      return HttpStatus.BAD_REQUEST;
    }
    if (prismaCode === 'P2025') {
      return HttpStatus.NOT_FOUND;
    }
    return HttpStatus.INTERNAL_SERVER_ERROR;
  }

  private prismaMessage(prismaCode?: string): string | undefined {
    if (prismaCode === 'P2002') {
      return 'A record with the same unique value already exists';
    }
    if (prismaCode === 'P2003') {
      return 'A related record does not exist';
    }
    if (prismaCode === 'P2025') {
      return 'Record not found';
    }
    return undefined;
  }
}