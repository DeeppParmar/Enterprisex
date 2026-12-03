import { Request } from 'express';
import { Errors } from '../utils/errors.js';

export function parseIfMatchVersion(req: Request): number {
  const raw = req.headers['if-match'];
  if (!raw || typeof raw !== 'string') {
    throw Errors.preconditionRequired('If-Match header with version is required');
  }
  const cleaned = raw.replace(/^W\//, '').replace(/"/g, '').trim();
  const v = Number(cleaned);
  if (!Number.isInteger(v) || v < 1) {
    throw Errors.badRequest('Invalid If-Match version');
  }
  return v;
}
