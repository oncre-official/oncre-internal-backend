import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsDateString,
  Min,
  ValidateNested,
  IsObject,
  ArrayMinSize,
  IsNotEmpty,
  Matches,
  ValidateIf,
} from 'class-validator';
import { ObjectId } from 'mongodb';

import { Product } from '@on/app/merchant/types/index.interface';
import { FileDto } from '@on/utils/dto/file.dto';

import { CaseStatus, RecoveryClassification, RecoveryMode } from '../types/index.interface';

import { ACCOUNT_NUMBER, ACCOUNT_NUMBER_MESSAGE, CaseFlagsDto, CaseGuarantorDto, CaseTagDto } from './index.dto';

const NIGERIAN_PHONE = /^(\+?234|0)[789]\d{9}$/;
const NIGERIAN_PHONE_MESSAGE = 'Phone number must be a valid Nigerian number (e.g., 08012345678 or +2348012345678)';

/** Can be left out, but unlike IsOptional, cannot be cleared with null */
const IsProvided = () => ValidateIf((_, value) => value !== undefined);

export class CreateCaseDto {
  @ApiProperty({ enum: RecoveryClassification, example: RecoveryClassification.MERCHANT })
  @IsEnum(RecoveryClassification)
  classification: RecoveryClassification;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  merchantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  merchantName: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  merchantPhone: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerPhone: string;

  @ApiPropertyOptional({
    description: 'ID of the state associated with the customer',
    example: '671234567890abcdef123456',
  })
  @IsMongoId()
  @IsOptional()
  stateId?: ObjectId;

  @ApiPropertyOptional({
    description: 'ID of the local government area associated with the customer',
    example: '671234567890abcdef123457',
  })
  @IsMongoId()
  @IsOptional()
  lgaId?: ObjectId;

  @ApiProperty({ example: 250000, description: 'Current outstanding balance' })
  @IsNumber()
  @IsPositive()
  outstandingBalance: number;

  @ApiPropertyOptional({ example: 50000, description: 'Amount already paid; defaults to zero' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  amountPaid?: number;

  @ApiPropertyOptional({ example: 300000, description: 'Original debt amount' })
  @IsOptional()
  @IsNumber()
  @IsPositive()
  amount?: number;

  @ApiProperty({ example: '2026-07-01', description: 'Due or default date' })
  @IsDateString()
  dueDate: Date;

  @ApiPropertyOptional({ example: '2026-06-15' })
  @IsOptional()
  @IsDateString()
  lastPaymentDate?: string;

  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @IsDateString()
  loanStartDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  product?: Product;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  paymentAccount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  agentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  supervisorId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  portfolioId?: string;

  @ApiPropertyOptional({ enum: RecoveryMode })
  @IsOptional()
  @IsEnum(RecoveryMode)
  recoveryMode?: RecoveryMode;

  @ApiPropertyOptional({ type: CaseTagDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CaseTagDto)
  tag?: CaseTagDto;

  @ApiPropertyOptional({ type: CaseFlagsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CaseFlagsDto)
  flags?: CaseFlagsDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  assetDetails?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priorRecoveryAttempts?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  supportingDocuments?: string[];
}

export class AssignCaseDto {
  @ApiProperty({
    description: 'IDs of the cases to assign',
    example: ['671234567890123456789012', '671234567890123456789013'],
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsMongoId({ each: true })
  caseIds: string[];

  @ApiProperty()
  @IsOptional()
  staffId: string;
}

export class UpdateCaseDto {
  @ApiProperty({ description: 'The updatedAt of the case being edited, used to detect edits by someone else' })
  @IsDateString()
  updatedAt: string;

  @ApiPropertyOptional({ description: 'Required for status, balance, officer, account or existing guarantor changes' })
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsProvided()
  @IsString()
  @IsNotEmpty()
  customerName?: string;

  @ApiPropertyOptional({ example: '08012345678', description: 'Primary phone, used for calls and messages' })
  @IsProvided()
  @Matches(NIGERIAN_PHONE, { message: NIGERIAN_PHONE_MESSAGE })
  customerPhone?: string;

  @ApiPropertyOptional({ example: '08012345678' })
  @IsOptional()
  @Matches(NIGERIAN_PHONE, { message: NIGERIAN_PHONE_MESSAGE })
  customerAlternativePhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerAddress?: string;

  @ApiPropertyOptional({ description: 'ID of the state associated with the customer' })
  @IsOptional()
  @IsMongoId()
  stateId?: string;

  @ApiPropertyOptional({ description: 'ID of the local government area associated with the customer' })
  @IsOptional()
  @IsMongoId()
  lgaId?: string;

  @ApiPropertyOptional({ example: '0123456789', description: 'Leave out to keep the saved account number' })
  @IsOptional()
  @Matches(ACCOUNT_NUMBER, { message: ACCOUNT_NUMBER_MESSAGE })
  paymentAccount?: string;

  @ApiPropertyOptional({ example: 'GTBank' })
  @IsOptional()
  @IsString()
  paymentBank?: string;

  @ApiPropertyOptional({ type: [CaseGuarantorDto], description: 'The full list. A guarantor left out is removed' })
  @IsProvided()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CaseGuarantorDto)
  guarantors?: CaseGuarantorDto[];

  @ApiPropertyOptional({ enum: CaseStatus })
  @IsProvided()
  @IsEnum(CaseStatus)
  status?: CaseStatus;

  @ApiPropertyOptional({ example: 150000, description: 'Current balance (admin only)' })
  @IsProvided()
  @IsNumber()
  @IsPositive()
  outstandingBalance?: number;

  @ApiPropertyOptional({ description: 'Staff ID of the assigned officer (admin only)' })
  @IsProvided()
  @IsMongoId()
  agentId?: string;
}

export class BulkUploadDto extends FileDto {
  @ApiPropertyOptional()
  @IsMongoId()
  @IsOptional()
  merchantId: string;
}
