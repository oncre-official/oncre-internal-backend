import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ApiResponseDTO {
  @ApiProperty({ type: 'boolean' })
  success: boolean | undefined;

  @ApiProperty()
  message: string | undefined;
}

// what a route sends back when the service throws. always HTTP 400
export class ApiErrorDTO {
  @ApiProperty({ example: false })
  success: boolean;

  @ApiProperty({ example: 'Something went wrong' })
  message: string;

  @ApiProperty({ type: 'object', additionalProperties: false, nullable: true, example: null })
  data: null;

  @ApiPropertyOptional({ description: 'Set on errors the app should handle on its own, see the route description' })
  code?: string;

  @ApiPropertyOptional({ description: 'Screen the app should open, sent with some codes' })
  nextStep?: string;
}

// what the guards and the body validation send back, with the real status
export class ApiGuardErrorDTO {
  @ApiProperty({ example: 401 })
  statusCode: number;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    description: 'A list of messages when the body fails validation',
    example: 'Unauthorized',
  })
  message: string | string[];

  @ApiProperty({ example: '/merchant/wallet' })
  path: string;

  @ApiPropertyOptional({ example: 'WALLET_RESTRICTED' })
  code?: string;
}
