import { ApiPropertyOptional } from '@nestjs/swagger';

import { QueryDto } from '@on/utils/dto/query.dto';
import { PaymentType } from '@on/utils/types';

import {
  InstallmentPaymentStatus,
  PaymentFrequency,
  PaymentGenerationStatus,
  PaymentPlanStatus,
  PaymentStatus,
} from '../types/index.interface';

export class QueryPaymentDto extends QueryDto {
  @ApiPropertyOptional({ enum: PaymentStatus, description: 'The payment status' })
  status?: PaymentStatus;

  @ApiPropertyOptional({ enum: PaymentType, description: 'The payment type' })
  type?: PaymentType;

  @ApiPropertyOptional({ description: 'The merchant id' })
  merchantId?: string;

  @ApiPropertyOptional({ description: 'The merchant id' })
  customerId: string;

  @ApiPropertyOptional({ description: 'The case id' })
  caseId?: string;
}

export class QueryPaymentPlanDto extends QueryDto {
  @ApiPropertyOptional({ enum: PaymentPlanStatus, description: 'The payment status' })
  status?: PaymentPlanStatus;

  @ApiPropertyOptional({ enum: PaymentFrequency, description: 'The payment frequency' })
  frequency?: PaymentFrequency;

  @ApiPropertyOptional({ description: 'The case id' })
  caseId?: string;
}

export class QueryPaymentInstallmentDto extends QueryDto {
  @ApiPropertyOptional({ enum: InstallmentPaymentStatus, description: 'The payment status' })
  status?: InstallmentPaymentStatus;

  @ApiPropertyOptional({ enum: PaymentGenerationStatus, description: 'The payment generation status' })
  generationStatus: PaymentGenerationStatus;

  @ApiPropertyOptional({ description: 'The payment plan id' })
  planId?: string;

  @ApiPropertyOptional({ description: 'The case id' })
  caseId?: string;
}
