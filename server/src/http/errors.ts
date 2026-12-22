import type { Response } from 'express';
import type { Ack, AppError, ErrorCode, ErrorResponse } from '../../../shared/src/index';

const statuses: Record<ErrorCode, number> = {
  BAD_REQUEST: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, ROOM_NOT_FOUND: 404,
  REGISTRATION_CLOSED: 409, NAME_INVALID: 400, NAME_TAKEN: 409, TEAM_FULL: 409,
  TEAM_LIMIT_REACHED: 409, TEAM_NAME_TAKEN: 409, NOT_ON_TEAM: 403, NOT_CAPTAIN: 403,
  NOT_ELIGIBLE: 403, INVALID_STATE: 409, BIDDING_CLOSED: 409, PAUSED: 409,
  ALREADY_LOCKED: 409, INVALID_BID: 400, RATE_LIMITED: 429, CONFLICT: 409, INTERNAL: 500,
};

export class HttpError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly status = statuses[code]) {
    super(message);
  }
}

export function sendError(response: Response, error: AppError, status = statuses[error.code]): void {
  response.status(status).json({ error } satisfies ErrorResponse);
}

/** A successful data-producing operation must actually provide its contracted DTO. */
export function ackData<T>(ack: Ack<T>): T {
  if (!ack.ok) throw new HttpError(ack.error.code, ack.error.message);
  if (ack.data === undefined) throw new Error('Successful acknowledgement omitted its response data');
  return ack.data;
}
