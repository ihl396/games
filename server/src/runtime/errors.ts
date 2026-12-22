import type { Ack, ErrorCode } from '../../../shared/src/index';

export function failure(code: ErrorCode, message: string): Extract<Ack<never>, { ok: false }> {
  return { ok: false, error: { code, message } };
}

export function safely<T>(operation: () => Ack<T>): Ack<T> {
  try { return operation(); } catch { return failure('INTERNAL', 'The server could not complete the operation.'); }
}
