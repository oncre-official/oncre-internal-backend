import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';

import { StaffTaskStatus } from '../types/index.interface';

export class UpdateTaskStatusDto {
  @ApiProperty({ enum: StaffTaskStatus, example: StaffTaskStatus.COMPLETED })
  @IsEnum(StaffTaskStatus)
  status: StaffTaskStatus;
}
