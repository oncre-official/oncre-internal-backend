import { Controller, Get, Param, Patch, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApiErrors, ApiOkData } from '@on/decorators/api-response.decorator';
import { Roles } from '@on/decorators/roles.decorator';
import { User } from '@on/decorators/user.decorator';
import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { ResponseDTO } from '@on/utils/types';

import { JwtAuthGuard } from '../auth/guard/auth.guard';
import { RoleGuard } from '../auth/guard/role.guard';

import { NotificationQueryDto } from './dto/notification.dto';
import { NotificationPageDTO } from './dto/notification.response';
import { NotificationService } from './notification.service';

import type { UserDocument } from '../user/model/user.model';
import type { Request, Response } from 'express';

@ApiTags('Merchant Notifications')
@ApiErrors({ auth: true, forbidden: 'Not a merchant account.' })
@ApiBearerAuth()
@Roles('merchant')
@UseGuards(JwtAuthGuard, RoleGuard)
@Controller('merchant/notifications')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @ApiOperation({ summary: 'Notifications', description: 'Newest first, with the unread count.' })
  @ApiOkData(NotificationPageDTO, 'Notifications')
  @Get()
  async list(
    @Query() query: NotificationQueryDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.notificationService.list(user._id, query));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Mark all as read', description: 'Sets readAt on every unread notification.' })
  @ApiOkData(null, 'Done')
  @Patch('read-all')
  async markAllRead(@User() user: UserDocument, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.notificationService.markAllRead(user._id));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Mark one as read', description: 'id is the notification _id. Reading it twice is fine.' })
  @ApiOkData(null, 'Done')
  @Patch(':id/read')
  async markRead(
    @Param('id') id: string,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.notificationService.markRead(user._id, id));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
