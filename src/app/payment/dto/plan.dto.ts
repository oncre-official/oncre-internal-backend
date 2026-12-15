import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength } from 'class-validator';

export enum TrancheType {
  Week = 'week',
  Month = 'month',
}

export enum PlanStatus {
  APPROVED = 'approved',
  ACCEPT = 'accept',
  REJECTED = 'rejected',
}

export class CreatePlanDto {
  @ApiProperty({ example: 'case_123', description: 'The case ID' })
  @IsString()
  @IsNotEmpty()
  caseId: string;

  @ApiProperty({ enum: TrancheType, example: TrancheType.Week, description: 'Tranche type' })
  @IsEnum(TrancheType)
  @IsNotEmpty()
  type: TrancheType;

  @ApiProperty({ example: 1000, description: 'The value amount' })
  @IsNumber()
  @IsNotEmpty()
  value: number;
}

export class UpdatePaymentPlanStatusDto {
  @ApiProperty({ enum: PlanStatus })
  @IsEnum(PlanStatus)
  status: PlanStatus;

  @ApiPropertyOptional({ example: 'The proposed instalment amount is too low.' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason?: string;
}
