import { Body, Controller, Get, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { FormDataRequest } from 'nestjs-form-data';

import { Roles } from '@on/decorators/roles.decorator';
import { User } from '@on/decorators/user.decorator';
import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { paginate } from '@on/helpers/pagination';
import { ApiResponseDTO } from '@on/utils/dto/response.dto';
import { ResponseDTO } from '@on/utils/types';

import { JwtAuthGuard } from '../auth/guard/auth.guard';
import { RoleGuard } from '../auth/guard/role.guard';
import { User as UserDocument } from '../user/model/user.model';

import { CaseService } from './case.service';
import { AssignCaseDto, BulkUploadDto, CreateCaseDto, UpdateCaseDto } from './dto/case.dto';
import { UpdateDisputeStatusDto } from './dto/dispute.dto';
import { QueryCaseDto, QueryDisputeDto } from './dto/query.dto';
import { caseRequestFilter } from './helper';
import { Case } from './model/case.model';

import type { Response, Request } from 'express';

@ApiTags('Case')
@ApiUnprocessableEntityResponse({ description: 'Error occurred', type: ApiResponseDTO })
@Controller('cases')
export class CaseController {
  constructor(private readonly caseService: CaseService) {}

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get cases',
    description: 'Allows users get cases',
  })
  @ApiOkResponse({ description: 'Get cases successful ', type: [Case] })
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Get()
  async findCase(@Query() query: QueryCaseDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const { skip, limit } = paginate(query);

      const filter = caseRequestFilter(query, { convertToRegex: false });

      const response = await this.caseService.find(filter, skip, limit);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get case disputes',
    description: 'Allows users get case disputes',
  })
  @ApiOkResponse({ description: 'Get case disputes successfully ', type: [Case] })
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Get('/disputes')
  async findDisputes(@Query() query: QueryDisputeDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const { skip, limit } = query;

      const filter = caseRequestFilter(query, { convertToRegex: false });

      const response = await this.caseService.findDispute(filter, skip, limit);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create case',
    description: 'Allows users create case',
  })
  @ApiOkResponse({ description: 'Create case successful ', type: ApiResponseDTO })
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Post('/')
  async createCase(
    @Body() payload: CreateCaseDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.caseService.create(user, payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update case',
    description: 'Allows admins update any case, and recovery officers update cases assigned to them',
  })
  @ApiOkResponse({ description: 'Update case successful ', type: ApiResponseDTO })
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Patch('/:id')
  async updateCase(
    @Param('id') id: string,
    @Body() payload: UpdateCaseDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.caseService.update(user, id, payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Upload cases',
    description: 'Allows users upload new cases',
  })
  @ApiOkResponse({ description: 'Case uploaded successfully', type: ApiResponseDTO })
  @ApiConsumes('multipart/form-data')
  @Roles('admin', 'super-admin', 'recovery-admin', 'recovery-officer')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @FormDataRequest()
  @Post('/bulk')
  async uploadCase(
    @Body() payload: BulkUploadDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.caseService.upload(user, payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Assign case to an agent',
    description: 'Allows users to assign cases',
  })
  @ApiOkResponse({ description: 'Create case successful ', type: ApiResponseDTO })
  @Roles('admin', 'super-admin', 'recovery-admin')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Post('assign')
  async assign(@Body() payload: AssignCaseDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const response = await this.caseService.assign(payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update dispute status',
    description: 'Allows authorized users to approve, escalate or resolve disputes',
  })
  @ApiOkResponse({ description: 'Dispute status updated successfully' })
  @Roles('admin', 'super-admin', 'recovery-admin')
  @UseGuards(JwtAuthGuard, RoleGuard)
  @Patch('/disputes/:id/status')
  async updateDisputeStatus(
    @Param('id') id: string,
    @Body() payload: UpdateDisputeStatusDto,
    @User() user: UserDocument,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.caseService.updateDisputeStatus(id, user, payload);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
