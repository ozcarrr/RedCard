// Uniform API errors: every error response is `{ error: { code, message } }`.
import type { ErrorRequestHandler, RequestHandler } from 'express';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (message: string, code = 'BAD_REQUEST') => new HttpError(400, code, message);
export const unauthorized = (message = 'Authentication required', code = 'UNAUTHORIZED') =>
  new HttpError(401, code, message);
export const forbidden = (message = 'You are not allowed to do that', code = 'FORBIDDEN') =>
  new HttpError(403, code, message);
export const notFound = (message = 'Not found', code = 'NOT_FOUND') => new HttpError(404, code, message);
export const conflict = (message: string, code = 'CONFLICT') => new HttpError(409, code, message);

export function sendError(
  res: Parameters<RequestHandler>[1],
  status: number,
  code: string,
  message: string,
): void {
  res.status(status).json({ error: { code, message } });
}

/** JSON 404 for unknown /api routes. */
export const apiNotFound: RequestHandler = (req, res) => {
  sendError(res, 404, 'NOT_FOUND', `No route for ${req.method} ${req.baseUrl}${req.path}`);
};

/** Final error handler. Never leaks stack traces or driver messages. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    sendError(res, err.status, err.code, err.message);
    return;
  }
  // body-parser errors (malformed JSON, payload too large, ...)
  if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
    const code = err.type === 'entity.parse.failed' ? 'INVALID_JSON' : 'BAD_REQUEST';
    const message = err.type === 'entity.parse.failed' ? 'Request body is not valid JSON' : 'Bad request';
    sendError(res, err.status, code, message);
    return;
  }
  console.error('[app] unhandled error:', err);
  sendError(res, 500, 'INTERNAL_ERROR', 'Internal server error');
};
