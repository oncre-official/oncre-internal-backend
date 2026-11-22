import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';

import { AppService } from './app.service';
import { ErrorResponse } from './handlers/responses';

import type { Response, Request } from 'express';

@Controller()
export class AppController {
  constructor(private readonly app: AppService) {}

  @Get()
  getHello(): string {
    return 'Hello, Wecome to On Cre Recovery!';
  }

  @ApiExcludeEndpoint()
  @Post('api/v1/payments/callback')
  @HttpCode(200)
  async handleWebhook(@Req() req: Request, @Res() res: Response) {
    try {
      await this.app.handlePaymentWebhook(req);

      return res.status(200).send('success');
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
