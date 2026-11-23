import { ApiProperty, ApiPropertyOptional, getSchemaPath } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
  ValidateNested,
  Equals,
} from 'class-validator';

import {
  CallbackTimeWindow,
  ConversationOutcome,
  DisputeReason,
  InstalmentFrequency,
  PaymentChannel,
  PaymentType,
  ProofSubmissionMethod,
  RefusalReason,
} from '../types/index.interface';

export class PromiseToPayDataDto {
  @ApiProperty({ example: '2025-01-15', description: 'Date the debtor promised to pay' })
  @IsDateString()
  promisedDate: string;

  @ApiProperty({ example: 1500.0, minimum: 0.01 })
  @IsNumber()
  @Min(0.01)
  promisedAmount: number;

  @ApiProperty({ enum: PaymentType, example: PaymentType.SINGLE })
  @IsEnum(PaymentType)
  paymentType: PaymentType;

  @ApiPropertyOptional({ example: 'bank_transfer' })
  @IsOptional()
  @IsString()
  paymentRoute?: string;
}

export class PartPaymentAgreedDataDto {
  @ApiProperty({ example: 3, minimum: 1 })
  @IsInt()
  @Min(1)
  numberOfInstalments: number;

  @ApiProperty({ example: 500.0, minimum: 0.01 })
  @IsNumber()
  @Min(0.01)
  amountPerInstalment: number;

  @ApiProperty({ enum: InstalmentFrequency })
  @IsEnum(InstalmentFrequency)
  frequency: InstalmentFrequency;

  @ApiProperty({ example: '2025-02-01' })
  @IsDateString()
  firstDueDate: string;

  @ApiProperty({ example: 500.0, minimum: 0.01 })
  @IsNumber()
  @Min(0.01)
  totalAmount: number;
}

export class AlreadyPaidDataDto {
  @ApiProperty({ example: '2025-01-05' })
  @IsDateString()
  paymentDate: string;

  @ApiProperty({ example: 1500.0, minimum: 0.01 })
  @IsNumber()
  @Min(0.01)
  amount: number;

  @ApiProperty({ enum: PaymentChannel })
  @IsEnum(PaymentChannel)
  channel: PaymentChannel;

  @ApiPropertyOptional({ example: 'TRX-123456' })
  @IsOptional()
  @IsString()
  reference?: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  proofAvailable: boolean;

  @ApiPropertyOptional({ enum: ProofSubmissionMethod })
  @ValidateIf((o) => o.proofAvailable === true)
  @IsEnum(ProofSubmissionMethod)
  proofSubmissionMethod?: ProofSubmissionMethod;
}

export class CallBackLaterDataDto {
  @ApiProperty({ example: '2025-01-20' })
  @IsDateString()
  callbackDate: string;

  @ApiProperty({ enum: CallbackTimeWindow })
  @IsEnum(CallbackTimeWindow)
  timeWindow: CallbackTimeWindow;

  @ApiPropertyOptional({ example: '14:30', description: 'Required when timeWindow = specific_time' })
  @ValidateIf((o) => o.timeWindow === CallbackTimeWindow.SPECIFIC_TIME)
  @IsString()
  specificTime?: string;

  @ApiProperty({ example: '+2348012345678' })
  @IsString()
  preferredNumber: string;
}

export class RefusedToPayDataDto {
  @ApiProperty({ enum: RefusalReason })
  @IsEnum(RefusalReason)
  reason: RefusalReason;

  @ApiProperty({ example: false })
  @IsBoolean()
  isDispute: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  canPaySmallerAmount?: boolean;
}

export class DebtorDisputesDataDto {
  @ApiProperty({ enum: ['full_balance', 'specific_amount'], example: 'specific_amount' })
  @IsEnum(['full_balance', 'specific_amount'])
  disputedPart: 'full_balance' | 'specific_amount';

  @ApiPropertyOptional({ example: 250.0, minimum: 0.01, description: 'Required when disputedPart = specific_amount' })
  @ValidateIf((o) => o.disputedPart === 'specific_amount')
  @IsNumber()
  @Min(0.01)
  disputedAmount?: number;

  @ApiProperty({ enum: DisputeReason })
  @IsEnum(DisputeReason)
  reason: DisputeReason;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  supportingDocumentsAvailable?: boolean;

  @ApiPropertyOptional({ enum: ProofSubmissionMethod })
  @IsOptional()
  @IsEnum(ProofSubmissionMethod)
  documentSubmissionMethod?: ProofSubmissionMethod;

  @ApiPropertyOptional({ example: 'The debtor claims the loan was already settled.' })
  @IsOptional()
  @IsString()
  debtorStatement?: string;
}

export class PromiseToPayOutcomeDto {
  @ApiProperty({ enum: ConversationOutcome, example: ConversationOutcome.PROMISE_TO_PAY })
  @Equals(ConversationOutcome.PROMISE_TO_PAY)
  conversationOutcome: ConversationOutcome.PROMISE_TO_PAY;

  @ApiProperty({ type: () => PromiseToPayDataDto })
  @ValidateNested()
  @Type(() => PromiseToPayDataDto)
  data: PromiseToPayDataDto;
}

export class PartPaymentAgreedOutcomeDto {
  @ApiProperty({ enum: ConversationOutcome, example: ConversationOutcome.PART_PAYMENT_AGREED })
  @Equals(ConversationOutcome.PART_PAYMENT_AGREED)
  conversationOutcome: ConversationOutcome.PART_PAYMENT_AGREED;

  @ApiProperty({ type: () => PartPaymentAgreedDataDto })
  @ValidateNested()
  @Type(() => PartPaymentAgreedDataDto)
  data: PartPaymentAgreedDataDto;
}

export class AlreadyPaidOutcomeDto {
  @ApiProperty({ enum: ConversationOutcome, example: ConversationOutcome.ALREADY_PAID })
  @Equals(ConversationOutcome.ALREADY_PAID)
  conversationOutcome: ConversationOutcome.ALREADY_PAID;

  @ApiProperty({ type: () => AlreadyPaidDataDto })
  @ValidateNested()
  @Type(() => AlreadyPaidDataDto)
  data: AlreadyPaidDataDto;
}

export class CallBackLaterOutcomeDto {
  @ApiProperty({ enum: ConversationOutcome, example: ConversationOutcome.CALL_BACK_LATER })
  @Equals(ConversationOutcome.CALL_BACK_LATER)
  conversationOutcome: ConversationOutcome.CALL_BACK_LATER;

  @ApiProperty({ type: () => CallBackLaterDataDto })
  @ValidateNested()
  @Type(() => CallBackLaterDataDto)
  data: CallBackLaterDataDto;
}

export class RefusedToPayOutcomeDto {
  @ApiProperty({ enum: ConversationOutcome, example: ConversationOutcome.REFUSED_TO_PAY })
  @Equals(ConversationOutcome.REFUSED_TO_PAY)
  conversationOutcome: ConversationOutcome.REFUSED_TO_PAY;

  @ApiProperty({ type: () => RefusedToPayDataDto })
  @ValidateNested()
  @Type(() => RefusedToPayDataDto)
  data: RefusedToPayDataDto;
}

export class DebtorDisputesOutcomeDto {
  @ApiProperty({ enum: ConversationOutcome, example: ConversationOutcome.DEBTOR_DISPUTES })
  @Equals(ConversationOutcome.DEBTOR_DISPUTES)
  conversationOutcome: ConversationOutcome.DEBTOR_DISPUTES;

  @ApiProperty({ type: () => DebtorDisputesDataDto })
  @ValidateNested()
  @Type(() => DebtorDisputesDataDto)
  data: DebtorDisputesDataDto;
}

export class CallOutcomeDtoBase {}

export type CallOutcomeDto =
  | PartPaymentAgreedOutcomeDto
  | PromiseToPayOutcomeDto
  | AlreadyPaidOutcomeDto
  | CallBackLaterOutcomeDto
  | RefusedToPayOutcomeDto
  | DebtorDisputesOutcomeDto;

export const CallOutcomeDtoDiscriminator = {
  discriminator: {
    property: 'conversationOutcome',
    subTypes: [
      {
        name: ConversationOutcome.PART_PAYMENT_AGREED,
        value: PartPaymentAgreedOutcomeDto,
      },
      {
        name: ConversationOutcome.PROMISE_TO_PAY,
        value: PromiseToPayOutcomeDto,
      },
      {
        name: ConversationOutcome.ALREADY_PAID,
        value: AlreadyPaidOutcomeDto,
      },
      {
        name: ConversationOutcome.CALL_BACK_LATER,
        value: CallBackLaterOutcomeDto,
      },
      {
        name: ConversationOutcome.REFUSED_TO_PAY,
        value: RefusedToPayOutcomeDto,
      },
      {
        name: ConversationOutcome.DEBTOR_DISPUTES,
        value: DebtorDisputesOutcomeDto,
      },
    ],
  },
  keepDiscriminatorProperty: true,
};

export const CallOutcomeDtoSwaggerDiscriminator = {
  oneOf: [
    { $ref: getSchemaPath(PartPaymentAgreedOutcomeDto) },
    { $ref: getSchemaPath(PromiseToPayOutcomeDto) },
    { $ref: getSchemaPath(AlreadyPaidOutcomeDto) },
    { $ref: getSchemaPath(CallBackLaterOutcomeDto) },
    { $ref: getSchemaPath(RefusedToPayOutcomeDto) },
    { $ref: getSchemaPath(DebtorDisputesOutcomeDto) },
  ],
  discriminator: {
    propertyName: 'conversationOutcome',
    mapping: {
      [ConversationOutcome.PROMISE_TO_PAY]: getSchemaPath(PromiseToPayOutcomeDto),
      [ConversationOutcome.PART_PAYMENT_AGREED]: getSchemaPath(PartPaymentAgreedOutcomeDto),
      [ConversationOutcome.ALREADY_PAID]: getSchemaPath(AlreadyPaidOutcomeDto),
      [ConversationOutcome.CALL_BACK_LATER]: getSchemaPath(CallBackLaterOutcomeDto),
      [ConversationOutcome.REFUSED_TO_PAY]: getSchemaPath(RefusedToPayOutcomeDto),
      [ConversationOutcome.DEBTOR_DISPUTES]: getSchemaPath(DebtorDisputesOutcomeDto),
    },
  },
};
