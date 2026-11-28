export class ChatPayError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ChatPayError';
    this.statusCode = statusCode;
  }
}
