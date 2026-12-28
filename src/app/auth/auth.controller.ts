import { Controller, Post, Body, Res, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApiErrors } from '@on/decorators/api-response.decorator';
import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { ApiResponseDTO } from '@on/utils/dto/response.dto';
import { ResponseDTO } from '@on/utils/types';

import { AuthService } from './auth.service';
import { LoginDto, ResetPasswordDto, SharedAuthDto } from './dto/auth.dto';
import { RateLimit, RateLimitGuard } from './guard/rate-limit.guard';

import type { Response, Request } from 'express';

@ApiTags('Auth')
@ApiErrors({ rateLimited: true })
@UseGuards(RateLimitGuard)
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @ApiOperation({
    summary: 'Login User',
    description:
      'Staff sign in. Merchants are refused, they sign in on the OnCRE app. Limit: 30 a minute per IP address.',
  })
  @ApiOkResponse({ description: 'User successful login', type: ApiResponseDTO })
  @Post('login')
  async signIn(@Body() payload: LoginDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const response = await this.authService.signin(payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'User Forget Password',
    description:
      'Sends a reset OTP to the phone number or email. The reply only has the userId, never the OTP. ' +
      'Merchants are refused. Limit: 20 every 10 minutes per IP address.',
  })
  @ApiOkResponse({ description: 'User password otp sent successful', type: ApiResponseDTO })
  @RateLimit(20, 600)
  @Post('forget-password')
  async forgetPassword(
    @Body() payload: SharedAuthDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.authService.forgetPassword(payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'User Reset their Password',
    description:
      'Reset the password with the OTP. 5 wrong codes and the OTP stops working, ask for a new one. ' +
      'Merchants are refused. Limit: 30 a minute per IP address.',
  })
  @ApiOkResponse({ description: 'Reset successful', type: ApiResponseDTO })
  @Post('reset-password')
  async resetPassword(
    @Body() payload: ResetPasswordDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.authService.resetPassword(payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
