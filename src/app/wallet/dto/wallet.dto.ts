import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { PageQueryDto } from '@on/utils/dto/pagination.dto';

import { EntryDirection, EntryType, IncomingStatus, ReviewOutcome, WithdrawalStatus } from '../types/wallet.interface';

const DATE_RULE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES_RULE = new RegExp(`^(${Object.values(EntryType).join('|')})(,(${Object.values(EntryType).join('|')}))*$`);

export { PageQueryDto };

// filters shared by the history and the statement
export class EntryFilterDto {
  @ApiPropertyOptional({
    description: 'One type or a comma list',
    example: 'case_payment,commission',
    enum: Object.values(EntryType).filter((type) => type !== EntryType.COLLECTION),
  })
  @IsOptional()
  @Matches(TYPES_RULE, { message: `type must be one or more of: ${Object.values(EntryType).join(', ')}` })
  type?: string;

  @ApiPropertyOptional({ enum: EntryDirection, description: 'credit = money in, debit = money out' })
  @IsOptional()
  @IsIn(Object.values(EntryDirection))
  direction?: EntryDirection;

  @ApiPropertyOptional({ description: 'Only entries for this case' })
  @IsOptional()
  @IsMongoId()
  caseId?: string;
}

export class TransactionFilterDto extends EntryFilterDto {
  @ApiPropertyOptional({ description: 'From this day (Lagos time)', example: '2026-11-01' })
  @IsOptional()
  @Matches(DATE_RULE, { message: 'from must be a date like 2026-11-01' })
  from?: string;

  @ApiPropertyOptional({ description: 'Up to and including this day (Lagos time)', example: '2026-11-30' })
  @IsOptional()
  @Matches(DATE_RULE, { message: 'to must be a date like 2026-11-30' })
  to?: string;
}

export class TransactionQueryDto extends IntersectionType(TransactionFilterDto, PageQueryDto) {}

export class StatementQueryDto extends EntryFilterDto {
  @ApiProperty({ description: 'From this day (Lagos time)', example: '2026-11-01' })
  @Matches(DATE_RULE, { message: 'from must be a date like 2026-11-01' })
  from: string;

  @ApiProperty({ description: 'Up to and including this day (Lagos time)', example: '2026-11-30' })
  @Matches(DATE_RULE, { message: 'to must be a date like 2026-11-30' })
  to: string;

  @ApiPropertyOptional({ enum: ['pdf', 'csv'], default: 'pdf' })
  @IsOptional()
  @IsIn(['pdf', 'csv'])
  format?: 'pdf' | 'csv';
}

// merchant side. with a caseId it's a case payment, without it's a top-up
export class MerchantPaymentAccountDto {
  @ApiProperty({ description: 'Naira', example: 100000 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(100)
  @Max(100_000_000)
  amount: number;

  @ApiPropertyOptional({ description: 'Case being paid. Leave out to fund your own wallet.' })
  @IsOptional()
  @IsMongoId()
  caseId?: string;
}

// staff side, always for a case
export class StaffPaymentAccountDto {
  @ApiProperty({ description: 'Naira', example: 100000 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(100)
  @Max(100_000_000)
  amount: number;

  @ApiProperty({ description: 'Case being paid' })
  @IsMongoId()
  caseId: string;
}

export class ReconciliationQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['matched', 'mismatch', 'error'] })
  @IsOptional()
  @IsString()
  status?: string;
}

export class WithdrawalCheckDto {
  @ApiProperty({ description: 'Bank id from GET /merchant/wallet/banks' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  bankId: string;

  @ApiProperty({ example: '0123456789' })
  @Matches(/^\d{10}$/, { message: 'accountNumber must be 10 digits' })
  accountNumber: string;

  @ApiProperty({ description: 'Naira, without the bank charge', example: 50000 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(100)
  @Max(100_000_000)
  amount: number;
}

export class CreateWithdrawalDto extends WithdrawalCheckDto {
  @ApiProperty({ example: '482913' })
  @Matches(/^\d{6}$/, { message: 'pin must be 6 digits' })
  pin: string;

  @ApiPropertyOptional({ description: "The phone's device ID" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deviceId?: string;
}

export class StaffWithdrawalQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: WithdrawalStatus, example: WithdrawalStatus.NEEDS_REVIEW })
  @IsOptional()
  @IsIn(Object.values(WithdrawalStatus))
  status?: WithdrawalStatus;
}

export class ResolveWithdrawalDto {
  @ApiProperty({ enum: ReviewOutcome, description: 'What Paga says happened to the transfer' })
  @IsIn(Object.values(ReviewOutcome))
  outcome: ReviewOutcome;

  @ApiProperty({ description: 'How you confirmed it. Staff only', example: 'Confirmed with Paga support, ticket 4821' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note: string;
}

export class StaffIncomingQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: IncomingStatus, example: IncomingStatus.FAILED })
  @IsOptional()
  @IsIn(Object.values(IncomingStatus))
  status?: IncomingStatus;
}

export class NotificationSettingsDto {
  @ApiProperty({ description: 'Turn paid SMS alerts on or off', example: true })
  @IsBoolean()
  smsAlerts: boolean;
}
