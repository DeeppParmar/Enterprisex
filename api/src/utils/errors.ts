export class DomainError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const Errors = {
  unauthorized: (msg = 'Authentication required') => new DomainError(401, 'UNAUTHORIZED', msg),
  forbidden: (msg = 'Insufficient permissions') => new DomainError(403, 'FORBIDDEN', msg),
  notFound: (msg = 'Resource not found') => new DomainError(404, 'NOT_FOUND', msg),
  conflict: (msg: string, details?: Record<string, unknown>) => new DomainError(409, 'CONFLICT', msg, details),
  duplicate: (msg: string, details?: Record<string, unknown>) => new DomainError(409, 'DUPLICATE', msg, details),
  preconditionRequired: (msg = 'If-Match header required') => new DomainError(428, 'PRECONDITION_REQUIRED', msg),
  badRequest: (msg: string, details?: Record<string, unknown>) => new DomainError(400, 'BAD_REQUEST', msg, details),
  unprocessable: (code: string, msg: string) => new DomainError(422, code, msg),
  tooManyRequests: (msg = 'Too many requests') => new DomainError(429, 'RATE_LIMITED', msg),
};
