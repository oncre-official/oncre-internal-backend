import { Body, Controller, Get, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { Roles } from '@on/decorators/roles.decorator';
import { User } from '@on/decorators/user.decorator';
import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { requestFilter } from '@on/helpers/filter';
import { paginate } from '@on/helpers/pagination';
import { ApiResponseDTO } from '@on/utils/dto/response.dto';
import { ResponseDTO } from '@on/utils/types';

import { JwtAuthGuard } from '../auth/guard/auth.guard';
import { RoleGuard } from '../auth/guard/role.guard';
import { User as UserDocument } from '../user/model/user.model';

import { CallService } from './call.service';
import { LogCallDto } from './dto/log.dto';
import {
  AlreadyPaidOutcomeDto,
  CallBackLaterOutcomeDto,
  DebtorDisputesOutcomeDto,
  PartPaymentAgreedOutcomeDto,
  PromiseToPayOutcomeDto,
  RefusedToPayOutcomeDto,
} from './dto/outcome.dto';
import { QueryCallDto, QueryCallLogDto } from './dto/query.dto';
import { Call } from './model/call.model';

import type { Response, Request } from 'express';

@ApiExtraModels(
  PromiseToPayOutcomeDto,
  PartPaymentAgreedOutcomeDto,
  AlreadyPaidOutcomeDto,
  CallBackLaterOutcomeDto,
  RefusedToPayOutcomeDto,
  DebtorDisputesOutcomeDto,
)
@ApiTags('Call')
@ApiUnprocessableEntityResponse({ description: 'Error occurred', type: ApiResponseDTO })
@Controller('calls')
export class CallController {
  constructor(private readonly callService: CallService) {}

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get calls',
    description: 'Allows users get calls',
  })
  @ApiOkResponse({ description: 'Get calls successful ', type: [Call] })
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Get()
  async findCall(@Query() query: QueryCallDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const { skip, limit } = paginate(query);

      const filter = requestFilter(query, { convertToRegex: false });

      const response = await this.callService.find(filter, skip, limit);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get call logs',
    description: 'Allows users get call Logs',
  })
  @ApiOkResponse({ description: 'Get call Logs successful ', type: [Call] })
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Get('logs')
  async findCallLog(@Query() query: QueryCallLogDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const { skip, limit } = query;

      const filter = requestFilter(query, { convertToRegex: false });

      const response = await this.callService.findLog(filter, skip, limit);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get Daily call queue',
    description: 'Allows users get daily call queues',
  })
  @ApiOkResponse({ description: 'Get call list successful ', type: [Call] })
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Get('queue')
  async findCallList(@Query() query: QueryCallDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const { skip, limit } = paginate(query);

      const filter = requestFilter(query, { dateField: 'scheduledFor', convertToRegex: false });

      const response = await this.callService.queue(filter, skip, limit);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Log Call',
    description: 'Allows admin log calls',
  })
  @ApiOkResponse({ description: 'Log call outcomes', type: ApiResponseDTO })
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Post('/log')
  async logCalls(
    @Body() payload: LogCallDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.callService.log(user, payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
