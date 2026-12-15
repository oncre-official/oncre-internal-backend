import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

import {
  InstallmentPaymentStatus,
  PaymentFrequency,
  PaymentGenerationStatus,
  PaymentPlanStatus,
} from './index.interface';

export interface IPaymentPlan extends IBaseType {
  caseId: ObjectId;
  outcomeId: ObjectId;
  merchantId: ObjectId;
  customerId: ObjectId;
  numberOfInstalments: number;
  amountPerInstalment: number;
  totalAmount: number;
  frequency: PaymentFrequency;
  status: PaymentPlanStatus;
  firstDueDate: Date;
  approvedAt?: Date;
  approvedBy?: ObjectId;
  acceptedAt?: Date;
  declinedAt?: Date;
  declineReason?: string;
  meta?: Record<string, any>;
}

export interface IPaymentInstallment extends IBaseType {
  planId: ObjectId;
  caseId: ObjectId;
  instalmentNumber: number;
  amount: number;
  dueDate: Date;
  status: InstallmentPaymentStatus;
  generationStatus: PaymentGenerationStatus;
  paymentUrl: string;
  reference: string;
  paymentId: ObjectId;
  paidAt: Date;
  reminderSent: boolean;
  reminderSentAt: Date;
  meta?: Record<string, any>;
}
