export class AppError extends Error {
  readonly statusCode: number;
  readonly isOperational: boolean;
  /** Optional machine-readable code the app can branch on (e.g. EMAIL_NOT_VERIFIED). */
  readonly code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name        = 'AppError';
    this.statusCode  = statusCode;
    this.isOperational = true;
    if (code) this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Machine-readable error codes sent as `{ error, code }`. */
export const ERROR_CODES = {
  /** The Cognito account exists but its email hasn't been confirmed with the 6-digit code yet. */
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
} as const;
