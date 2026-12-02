import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Geçersiz istek verisi.',
          details: error.issues,
        },
      });
    }

    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      });
    }

    const maybeFastifyError = error as { statusCode?: number; message?: string };
    if (
      typeof maybeFastifyError.statusCode === 'number' &&
      maybeFastifyError.statusCode >= 400 &&
      maybeFastifyError.statusCode < 500
    ) {
      return reply.status(maybeFastifyError.statusCode).send({
        error: {
          code: 'HTTP_ERROR',
          message: maybeFastifyError.message ?? 'Geçersiz istek.',
        },
      });
    }

    app.log.error(error, 'Beklenmeyen sunucu hatası');
    return reply.status(500).send({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Beklenmeyen bir sunucu hatası oluştu.',
      },
    });
  });
}
