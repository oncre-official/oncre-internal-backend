import { applyDecorators, HttpStatus, Type } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';

import { ApiErrorDTO, ApiGuardErrorDTO } from '@on/utils/dto/response.dto';

interface IApiErrors {
  // route needs a token, so it can give 401
  auth?: boolean;
  // when the route can give 403, e.g. 'Not a merchant, or the wallet is not ready'
  forbidden?: string;
  // route sits behind RateLimitGuard
  rateLimited?: boolean;
}

/**
 * Success reply: { success: true, message, data }. Pass null as the model when data is always null.
 */
export function ApiOkData(model: Type<unknown> | null, description: string, options: { isArray?: boolean } = {}) {
  let data: Record<string, unknown> = { type: 'object', nullable: true, example: null };
  if (model) {
    const ref = { $ref: getSchemaPath(model) };
    data = options.isArray ? { type: 'array', items: ref } : ref;
  }

  const decorators = [
    ApiResponse({
      status: HttpStatus.OK,
      description,
      schema: {
        type: 'object',
        required: ['success', 'message', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string' },
          data,
        },
      },
    }),
  ];
  if (model) decorators.unshift(ApiExtraModels(model));

  return applyDecorators(...decorators);
}

/**
 * The error replies a group of routes can give. Put it on the controller.
 */
export function ApiErrors(options: IApiErrors = {}) {
  const decorators = [
    ApiExtraModels(ApiErrorDTO, ApiGuardErrorDTO),
    ApiResponse({
      status: HttpStatus.BAD_REQUEST,
      description:
        'The request was refused. Usually { success: false, message, data: null, code?, nextStep? }. ' +
        'A body that fails validation gives { statusCode: 400, message: [..], path } instead.',
      schema: { oneOf: [{ $ref: getSchemaPath(ApiErrorDTO) }, { $ref: getSchemaPath(ApiGuardErrorDTO) }] },
    }),
  ];

  if (options.auth) {
    decorators.push(
      ApiResponse({
        status: HttpStatus.UNAUTHORIZED,
        description: 'Missing, expired or signed-out token.',
        type: ApiGuardErrorDTO,
      }),
    );
  }
  if (options.forbidden) {
    decorators.push(
      ApiResponse({ status: HttpStatus.FORBIDDEN, description: options.forbidden, type: ApiGuardErrorDTO }),
    );
  }
  if (options.rateLimited) {
    decorators.push(
      ApiResponse({
        status: HttpStatus.TOO_MANY_REQUESTS,
        description: 'Too many requests from this IP address. The message says how many seconds to wait.',
        type: ApiGuardErrorDTO,
      }),
    );
  }

  return applyDecorators(...decorators);
}

/**
 * Lists the error codes a route can give in its 400 reply. The app should check `code`, not the message.
 */
export function ApiErrorCodes(codes: Record<string, string>) {
  const list = Object.entries(codes)
    .map(([code, meaning]) => `\`${code}\`: ${meaning}`)
    .join('\n\n');

  return applyDecorators(
    ApiExtraModels(ApiErrorDTO, ApiGuardErrorDTO),
    ApiResponse({
      status: HttpStatus.BAD_REQUEST,
      description:
        'The request was refused: { success: false, message, data: null, code?, nextStep? }. ' +
        `A body that fails validation gives { statusCode: 400, message: [..], path } instead.\n\nCodes:\n\n${list}`,
      schema: { oneOf: [{ $ref: getSchemaPath(ApiErrorDTO) }, { $ref: getSchemaPath(ApiGuardErrorDTO) }] },
    }),
  );
}
