import { Body, Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags, ApiUnprocessableEntityResponse } from '@nestjs/swagger';

import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { requestFilter } from '@on/helpers/filter';
import { paginate } from '@on/helpers/pagination';
import { ApiResponseDTO } from '@on/utils/dto/response.dto';
import { ResponseDTO } from '@on/utils/types';

import { JwtAuthGuard } from '../auth/guard/auth.guard';
import { StaffGuard } from '../auth/guard/staff.guard';

import { QueryMessageDto } from './dto/query.dto';
import { MessageService } from './message.service';
import { Message } from './model/message.model';

import type { Response, Request } from 'express';

@ApiTags('Message')
@ApiUnprocessableEntityResponse({ description: 'Error occurred', type: ApiResponseDTO })
@Controller('messages')
export class MessageController {
  constructor(private readonly messageService: MessageService) {}

  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get messages',
    description: 'Allows users get messages',
  })
  @ApiOkResponse({ description: 'Get messages successful ', type: [Message] })
  @UseGuards(JwtAuthGuard, StaffGuard)
  @Get()
  async findMessage(@Query() query: QueryMessageDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      const { skip, limit } = paginate(query);

      const filter = requestFilter(query, { convertToRegex: false });

      const response = await this.messageService.find(filter, skip, limit);

      return JsonResponse(res, response);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
