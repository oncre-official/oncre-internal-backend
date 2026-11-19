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

import { PaymentType } from '@on/utils/types';

import {
  CallbackTimeWindow,
  ConversationOutcome,
  DisputeReason,
  InstalmentFrequency,
  PaymentChannel,
  ProofSubmissionMethod,
  RefusalReason,
} from '../types/index.interface';

export class PromiseToPayDataDto {
  @IsDateString()
  promisedDate: string;

  @IsNumber()
  @Min(0.01)
  promisedAmount: number;

  @IsEnum(PaymentType)
  paymentType: PaymentType;

  @IsOptional()
  @IsString()
  paymentRoute?: string;
}

export class PartPaymentAgreedDataDto {
  @IsInt()
  @Min(1)
  numberOfInstalments: number;

  @IsNumber()
  @Min(0.01)
  amountPerInstalment: number;

  @IsEnum(InstalmentFrequency)
  frequency: InstalmentFrequency;

  @IsDateString()
  firstDueDate: string;
}

export class AlreadyPaidDataDto {
  @IsDateString()
  paymentDate: string;

  @IsNumber()
  @Min(0.01)
  amount: number;

  @IsEnum(PaymentChannel)
  channel: PaymentChannel;

  @IsOptional()
  @IsString()
  reference?: string;

  @IsBoolean()
  proofAvailable: boolean;

  @ValidateIf((o) => o.proofAvailable === true)
  @IsEnum(ProofSubmissionMethod)
  proofSubmissionMethod?: ProofSubmissionMethod;
}

export class CallBackLaterDataDto {
  @IsDateString()
  callbackDate: string;

  @IsEnum(CallbackTimeWindow)
  timeWindow: CallbackTimeWindow;

  @ValidateIf((o) => o.timeWindow === CallbackTimeWindow.SPECIFIC_TIME)
  @IsString()
  specificTime?: string;

  @IsString()
  preferredNumber: string;
}

export class RefusedToPayDataDto {
  @IsEnum(RefusalReason)
  reason: RefusalReason;

  @IsBoolean()
  isDispute: boolean;

  @IsOptional()
  @IsBoolean()
  canPaySmallerAmount?: boolean;
}

export class DebtorDisputesDataDto {
  @IsEnum(['full_balance', 'specific_amount'])
  disputedPart: 'full_balance' | 'specific_amount';

  @ValidateIf((o) => o.disputedPart === 'specific_amount')
  @IsNumber()
  @Min(0.01)
  disputedAmount?: number;

  @IsEnum(DisputeReason)
  reason: DisputeReason;

  @IsOptional()
  @IsBoolean()
  supportingDocumentsAvailable?: boolean;

  @IsOptional()
  @IsEnum(ProofSubmissionMethod)
  documentSubmissionMethod?: ProofSubmissionMethod;

  @IsOptional()
  @IsString()
  debtorStatement?: string;
}

export class PromiseToPayOutcomeDto {
  @Equals(ConversationOutcome.PROMISE_TO_PAY)
  conversationOutcome: ConversationOutcome.PROMISE_TO_PAY;

  @ValidateNested()
  @Type(() => PromiseToPayDataDto)
  data: PromiseToPayDataDto;
}

export class PartPaymentAgreedOutcomeDto {
  @Equals(ConversationOutcome.PART_PAYMENT_AGREED)
  conversationOutcome: ConversationOutcome.PART_PAYMENT_AGREED;

  @ValidateNested()
  @Type(() => PartPaymentAgreedDataDto)
  data: PartPaymentAgreedDataDto;
}

export class AlreadyPaidOutcomeDto {
  @Equals(ConversationOutcome.ALREADY_PAID)
  conversationOutcome: ConversationOutcome.ALREADY_PAID;

  @ValidateNested()
  @Type(() => AlreadyPaidDataDto)
  data: AlreadyPaidDataDto;
}

export class CallBackLaterOutcomeDto {
  @Equals(ConversationOutcome.CALL_BACK_LATER)
  conversationOutcome: ConversationOutcome.CALL_BACK_LATER;

  @ValidateNested()
  @Type(() => CallBackLaterDataDto)
  data: CallBackLaterDataDto;
}

export class RefusedToPayOutcomeDto {
  @Equals(ConversationOutcome.REFUSED_TO_PAY)
  conversationOutcome: ConversationOutcome.REFUSED_TO_PAY;

  @ValidateNested()
  @Type(() => RefusedToPayDataDto)
  data: RefusedToPayDataDto;
}

export class DebtorDisputesOutcomeDto {
  @Equals(ConversationOutcome.DEBTOR_DISPUTES)
  conversationOutcome: ConversationOutcome.DEBTOR_DISPUTES;

  @ValidateNested()
  @Type(() => DebtorDisputesDataDto)
  data: DebtorDisputesDataDto;
}

export const CallOutcomeDtoDiscriminator = {
  discriminator: {
    property: 'conversationOutcome',
    subTypes: [
      {
        name: ConversationOutcome.PROMISE_TO_PAY,
        value: PromiseToPayOutcomeDto,
      },
      {
        name: ConversationOutcome.PART_PAYMENT_AGREED,
        value: PartPaymentAgreedOutcomeDto,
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

export class CallOutcomeDtoBase {}

export type CallOutcomeDto =
  | PromiseToPayOutcomeDto
  | PartPaymentAgreedOutcomeDto
  | AlreadyPaidOutcomeDto
  | CallBackLaterOutcomeDto
  | RefusedToPayOutcomeDto
  | DebtorDisputesOutcomeDto;
