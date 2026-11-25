import { Body, Controller, Get, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags, ApiUnprocessableEntityResponse } from '@nestjs/swagger';

import { Roles } from '@on/decorators/roles.decorator';
import { User } from '@on/decorators/user.decorator';
import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { requestFilter } from '@on/helpers/filter';
import { ApiResponseDTO } from '@on/utils/dto/response.dto';
import { ResponseDTO } from '@on/utils/types';

import { JwtAuthGuard } from '../auth/guard/auth.guard';
import { RoleGuard } from '../auth/guard/role.guard';
import { User as UserDocument } from '../user/model/user.model';

import { CreatePlanDto, UpdatePaymentPlanStatusDto } from './dto/plan.dto';
import { QueryPaymentDto, QueryPaymentPlanDto } from './dto/query.dto';
import { ReconcilePaymentDto } from './dto/reconcillation.dto';
import { Payment } from './model/payment.model';
import { PaymentService } from './payment.service';

import type { Response, Request } from 'express';

@ApiTags('Payment')
@ApiUnprocessableEntityResponse({ description: 'Error occurred', type: ApiResponseDTO })
@Controller('api/v1/payments')
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get payments',
    description: 'Allows users get payments',
  })
  @ApiOkResponse({ description: 'Get payments successful ', type: [Payment] })
  @Roles('admin', 'super-admin', 'recovery')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Get()
  async findPayment(@Query() query: QueryPaymentDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const { skip, limit } = query;

      const filter: any = requestFilter(query, { convertToRegex: false });

      const response = await this.paymentService.find(filter, skip, limit);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get payment installments plan',
    description: 'Allows users get payment installment plan',
  })
  @ApiOkResponse({ description: 'Get payments installment plan successful ', type: [Payment] })
  @Roles('admin', 'super-admin', 'recovery')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Get('plans')
  async findPaymentPlan(
    @Query() query: QueryPaymentPlanDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const { skip, limit } = query;

      const filter = requestFilter(query, { convertToRegex: false });

      const response = await this.paymentService.findPlan(filter, skip, limit);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create payment plan',
    description: 'Allows users create payment plan',
  })
  @ApiOkResponse({ description: 'Create plan successful ', type: ApiResponseDTO })
  @Roles('admin', 'super-admin', 'recovery')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Post('/')
  async createPlan(@Body() payload: CreatePlanDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const response = await this.paymentService.createPlan(payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update payment plan status',
    description: 'Allows authorized users to approve, accept or reject payment plans.',
  })
  @ApiOkResponse({ description: 'Payment plan status updated successfully' })
  @Roles('admin', 'super-admin', 'recovery-admin')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Patch('/plans/:id/status')
  async updatePaymentPlanStatus(
    @Param('id') id: string,
    @Body() payload: UpdatePaymentPlanStatusDto,
    @User() user: UserDocument,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.paymentService.updatePlanStatus(id, user, payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Reconcile payment',
    description: 'Allows admin reconcile payment.',
  })
  @ApiOkResponse({ description: 'Payment reconciled successfully' })
  @Roles('admin', 'super-admin', 'recovery-admin')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Patch('/reconcile/:id')
  async reconcilePlan(
    @Param('id') id: string,
    @Body() payload: ReconcilePaymentDto,
    @User() user: UserDocument,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.paymentService.reconcilePayment(id, user, payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
