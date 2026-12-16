import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsMongoId, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

import { ICaseAssetDetails, ICaseFlags, ICaseGuarantor } from '../types/index.interface';

export const ACCOUNT_NUMBER = /^\d{10}$/;
export const ACCOUNT_NUMBER_MESSAGE = 'Account number must be 10 digits';

export class CaseGuarantorDto implements ICaseGuarantor {
  @ApiPropertyOptional({ description: 'ID of an existing guarantor. Leave out to add a new one' })
  @IsOptional()
  @IsMongoId()
  _id?: string;

  @ApiProperty({ example: 'Jane Doe' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: '12 Admiralty Way, Lekki' })
  @IsString()
  @IsNotEmpty()
  address: string;

  @ApiPropertyOptional({ example: '0123456789', description: 'Leave out to keep the saved account number' })
  @IsOptional()
  @Matches(ACCOUNT_NUMBER, { message: ACCOUNT_NUMBER_MESSAGE })
  accountNumber?: string;

  @ApiPropertyOptional({ example: 'GTBank' })
  @IsOptional()
  @IsString()
  bankName?: string;
}

export class CaseTagDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  campaign?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  product?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  debtAage?: string;
}

export class CaseFlagsDto implements ICaseFlags {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  paymentInApproval?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  disputeOpen?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  callbackOpen?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  planApprovalPending?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  wrongNumber?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  reconciliationOpen?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  inContinuationWorkflow?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  escalationApproved?: boolean;
}

export class CaseAssetDetailsDto implements ICaseAssetDetails {
  @ApiPropertyOptional({ example: 'Samsung Galaxy A15' })
  @IsOptional()
  @IsString()
  deviceModel?: string;

  @ApiPropertyOptional({ example: 'IMEI-123456789' })
  @IsOptional()
  @IsString()
  serialNumber?: string;

  @ApiPropertyOptional({ example: 'LOCKED' })
  @IsOptional()
  @IsString()
  lockStatus?: string;

  [key: string]: unknown;
}
