import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ObjectId } from 'mongodb';

import { CallDisposition } from '../types/index.interface';

import { CallOutcomeDtoBase, CallOutcomeDtoDiscriminator, CallOutcomeDtoSwaggerDiscriminator } from './outcome.dto';

import type { CallOutcomeDto } from './outcome.dto';

export class SwitchedOffDetailsDto {
  @IsOptional()
  @IsDateString()
  betterTimeToCall?: string;

  @IsOptional()
  @IsString()
  alternateNumber?: string;

  @IsOptional()
  @IsEmail()
  alternateEmail?: string;
}

export class WrongNumberDetailsDto {
  @IsOptional()
  @IsString()
  respondent: string;

  @IsBoolean()
  knowsDebtor: boolean;

  @IsOptional()
  @IsString()
  offeredNumber?: string;
}

export class LogCallDto {
  @ApiProperty({ example: 'The call id', description: 'The call id' })
  @IsMongoId()
  @IsNotEmpty()
  callId: ObjectId;

  @ApiProperty({ enum: CallDisposition })
  @IsEnum(CallDisposition)
  @IsNotEmpty()
  disposition: CallDisposition;

  @ApiProperty()
  @ValidateIf((o) => o.disposition === CallDisposition.ANSWERED)
  @IsBoolean()
  identityConfirmed?: boolean;

  @ApiPropertyOptional()
  @ValidateIf((o) => o.disposition === CallDisposition.ANSWERED && (!o.outcomes || o.outcomes.length === 0))
  @IsString()
  @MaxLength(500)
  reasonNothingAgreed?: string;

  @ApiPropertyOptional()
  @ValidateIf((o) => o.disposition === CallDisposition.SWITCHED_OFF)
  @ValidateNested()
  @Type(() => SwitchedOffDetailsDto)
  switchedOffDetails?: SwitchedOffDetailsDto;

  @ApiPropertyOptional()
  @ValidateIf((o) => o.disposition === CallDisposition.WRONG_NUMBER)
  @ValidateNested()
  @Type(() => WrongNumberDetailsDto)
  wrongNumberDetails?: WrongNumberDetailsDto;

  @ApiPropertyOptional({
    ...CallOutcomeDtoSwaggerDiscriminator,
  })
  @ValidateIf((o) => o.disposition === CallDisposition.ANSWERED)
  @IsOptional()
  @ValidateNested()
  @Type(() => CallOutcomeDtoBase, CallOutcomeDtoDiscriminator)
  outcome?: CallOutcomeDto;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({ example: 'Call note', description: 'Call note' })
  @IsString()
  @IsOptional()
  note: string;
}
