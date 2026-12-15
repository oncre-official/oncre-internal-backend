import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';

import { DisputeStatus } from '../types/dispute.interface';

export class UpdateDisputeStatusDto {
  @ApiProperty({ enum: DisputeStatus })
  @IsEnum(DisputeStatus)
  status: DisputeStatus;
}
