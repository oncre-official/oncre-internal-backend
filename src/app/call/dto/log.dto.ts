import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsMongoId, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ObjectId } from 'mongodb';

import { CallOutcome } from '../types/index.interface';

export class LogCallDto {
  @ApiProperty({ example: 'The call id', description: 'The call id' })
  @IsMongoId()
  @IsNotEmpty()
  callId: ObjectId;

  @ApiProperty({ enum: CallOutcome })
  @IsEnum(CallOutcome)
  @IsNotEmpty()
  outcome: CallOutcome;

  @ApiPropertyOptional({ example: 'Call note', description: 'Call note' })
  @IsString()
  @IsOptional()
  note: string;
}
