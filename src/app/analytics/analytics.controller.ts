import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags, ApiUnprocessableEntityResponse } from '@nestjs/swagger';

import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { ApiResponseDTO } from '@on/utils/dto/response.dto';
import { ResponseDTO } from '@on/utils/types';

import { JwtAuthGuard } from '../auth/guard/auth.guard';
import { RoleGuard } from '../auth/guard/role.guard';

import { AnalyticsService } from './analytics.service';
import { AnalyticsQueryDto } from './dto/query.dto';

import type { Response, Request } from 'express';

@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RoleGuard)
@ApiTags('Analytics')
@ApiUnprocessableEntityResponse({ description: 'Error occurred', type: ApiResponseDTO })
@Controller('api/v1/analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  /**
   * OVERVIEW COLLECTION
   */
  @ApiOperation({
    summary: 'Analytics overview',
    description: 'Total merchants (by type), active recovery cases, total staff and total audit events',
  })
  @ApiOkResponse({ description: 'Analytics overview successful' })
  @Get('overview')
  async overview(@Query() query: AnalyticsQueryDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.overview(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  /**
   * CALL/OUTCOME COLLECTION
   */

  @ApiOperation({
    summary: 'Call outcome overview',
    description:
      'Summary cards, outcome distribution (pie), per-outcome amount/count/share, merchant vs financial institution and the outcome table',
  })
  @ApiOkResponse({ description: 'Call outcome overview successful' })
  @Get('call-outcomes/overview')
  async callOutcomeOverview(
    @Query() query: AnalyticsQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.callOutcomeOverview(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Call outcomes',
    description: 'Bar chart of conversation outcomes (call outcomes) and call dispositions (call logs)',
  })
  @ApiOkResponse({ description: 'Call outcomes successful' })
  @Get('call-outcomes')
  async callOutcomes(
    @Query() query: AnalyticsQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.callOutcomeBreakdown(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Call queue overview',
    description: 'Daily call queue (total / merchant / financial institution), all scheduled calls and all messages',
  })
  @ApiOkResponse({ description: 'Call queue overview successful' })
  @Get('calls/overview')
  async callQueueOverview(
    @Query() query: AnalyticsQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.callQueueOverview(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Call log overview',
    description: 'Call logs (total / merchant / financial institution), callers, disputes and logs per disposition',
  })
  @ApiOkResponse({ description: 'Call log overview successful' })
  @Get('call-logs/overview')
  async callLogOverview(
    @Query() query: AnalyticsQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.callLogOverview(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  /**
   * DEBT/CASES COLLECTION
   */

  @ApiOperation({
    summary: 'Recovered vs outstanding',
    description: 'Bar chart of amount recovered vs outstanding balance per month (defaults to the last 12 months)',
  })
  @ApiOkResponse({ description: 'Recovered vs outstanding successful' })
  @Get('recovery-vs-outstanding')
  async recoveryVsOutstanding(
    @Query() query: AnalyticsQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.recoveryVsOutstanding(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Debt aging',
    description: 'Pie chart of outstanding debt grouped by days past due (0-30, 31-60, 61-90, 91-180, 180+)',
  })
  @ApiOkResponse({ description: 'Debt aging successful' })
  @Get('debt-aging')
  async debtAging(@Query() query: AnalyticsQueryDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.debtAging(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Debt by geopolitical zone',
    description: 'Outstanding debt, recovered amount and case count per geopolitical zone',
  })
  @ApiOkResponse({ description: 'Debt by zone successful' })
  @Get('debt-by-zone')
  async debtByZone(@Query() query: AnalyticsQueryDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.debtByZone(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Case assignment analytics',
    description:
      'Intake, assigned and unassigned cases plus cases per officer, split into standard and financial-institution merchants',
  })
  @ApiOkResponse({ description: 'Case assignment analytics successful' })
  @Get('cases/assignment')
  async caseAssignment(
    @Query() query: AnalyticsQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.caseAssignment(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  /**
   * FINANCIAL INSTITUTION COLLECTION
   */

  @ApiOperation({
    summary: 'Financial institution overview',
    description:
      'Total financial institutions, accounts, recovered accounts, amount recovered, amount outstanding and assigned cases',
  })
  @ApiOkResponse({ description: 'Financial institution overview successful' })
  @Get('financial-institutions/overview')
  async financialInstitutionOverview(
    @Query() query: AnalyticsQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const response = await this.analyticsService.financialInstitutionOverview(query);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
