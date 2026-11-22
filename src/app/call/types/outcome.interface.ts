import { ObjectId } from 'mongodb';

import { RecoveryState } from '@on/app/case/types/index.interface';
import { IBaseType } from '@on/utils/types';

import { ConversationOutcome } from './index.interface';

export enum PromiseStatus {
  PENDING = 'pending',
  PAYMENT_IN_APPROVAL = 'payment_in_approval',
  PAID = 'paid',
  MISSED = 'missed',
  CANCELLED = 'cancelled',
}

export enum RecoveryTaskStatus {
  PENDING = 'pending',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  OVERDUE = 'overdue',
}

export interface IPromiseToPay {
  promisedDate: Date;
  promisedAmount: number;
  paymentType: 'single' | 'instalments';
  paymentRoute?: string;
}

export interface IPartPaymentAgreed {
  numberOfInstalments: number;
  amountPerInstalment: number;
  frequency: string;
  firstDueDate: Date;
  totalAmount: number;
  balanceDifference: number;
}

export interface IAlreadyPaid {
  paymentDate: Date;
  amount: number;
  channel: string;
  reference?: string;
  proofAvailable: boolean;
  proofSubmissionMethod?: string;
}

export interface ICallBackLater {
  callbackDate: Date;
  timeWindow: string;
  specificTime?: string;
  preferredNumber: string;
}

export interface IRefusedToPay {
  reason: string;
  isDispute: boolean;
  canPaySmallerAmount?: boolean;
}

export interface IDebtorDisputes {
  disputedAmount: number;
  reason: string;
  supportingDocuments?: string[];
  debtorStatement?: string;
}

export interface ICallOutcome extends IBaseType {
  caseId: ObjectId;
  callId: ObjectId;
  callLogId: ObjectId;
  merchantId: ObjectId;
  customerId: ObjectId;
  agentId: ObjectId;
  outcome: ConversationOutcome;
  data: IPromiseToPay | IPartPaymentAgreed | IAlreadyPaid | ICallBackLater | IRefusedToPay | IDebtorDisputes;
  refModel?: 'PromiseToPay' | 'PaymentPlan' | 'PaymentReconciliation' | 'Callback' | 'Dispute';
  refId?: ObjectId;
  recoveryState?: RecoveryState;
  processed: boolean;
  processedAt?: Date;
  meta?: Record<string, any>;
}
