import { HttpException, HttpStatus } from '@nestjs/common';

export interface ICodedError {
  message: string;
  // for the app to check, like WALLET_RESTRICTED
  code: string;
  // screen to send the user to, if any
  nextStep?: string;
}

/**
 * Error with a code the app can check. ErrorResponse and the global filter both pass code and nextStep through.
 */
export class CodedException extends HttpException {
  constructor(error: ICodedError, status: HttpStatus = HttpStatus.FORBIDDEN) {
    super(error, status);
  }
}

// pulls code and nextStep off a CodedException, empty for anything else
export function errorCodeFields(error: unknown): { code?: string; nextStep?: string } {
  const body: any = error instanceof HttpException ? error.getResponse() : undefined;
  if (!body || typeof body !== 'object' || typeof body.code !== 'string') return {};

  return { code: body.code, ...(body.nextStep ? { nextStep: body.nextStep } : {}) };
}
