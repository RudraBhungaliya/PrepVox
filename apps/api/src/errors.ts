export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const tooMany = () => new AppError(429, 'RATE_LIMITED', 'Too many requests. Wait a minute and try again.');
export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found.`);
