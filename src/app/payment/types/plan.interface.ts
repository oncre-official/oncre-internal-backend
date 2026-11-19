import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

export enum PaymentPlanStatus {
  PENDING = 'pending',
  AWAITING_ACCEPTANCE = 'awaiting_acceptance',
  ACTIVE = 'active',
  DECLINED = 'declined',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

export enum InstalmentStatus {
  PENDING = 'pending',
  DUE = 'due',
  PAYMENT_IN_APPROVAL = 'payment_in_approval',
  PAID = 'paid',
  MISSED = 'missed',
}

export interface IPaymentPlan extends IBaseType {
  caseId: ObjectId;
  callOutcomeId: ObjectId;
  merchantId: ObjectId;
  customerId: ObjectId;
  numberOfInstalments: number;
  amountPerInstalment: number;
  totalAmount: number;
  frequency: 'weekly' | 'fortnightly' | 'monthly';
  firstDueDate: Date;
  status: PaymentPlanStatus;
  approvedAt?: Date;
  approvedBy?: ObjectId;
  acceptedAt?: Date;
  declinedAt?: Date;
  declineReason?: string;
}

export interface IPaymentInstalment extends IBaseType {
  paymentPlanId: ObjectId;
  caseId: ObjectId;
  instalmentNumber: number;
  amount: number;
  dueDate: Date;
  status: InstalmentStatus;
  paymentId?: ObjectId;
  paidAt?: Date;
}
