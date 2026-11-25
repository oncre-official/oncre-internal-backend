import { ObjectId } from 'mongodb';

import { IBaseType, PaymentType } from '@on/utils/types';

import { PaymentStatus } from './index.interface';

export interface IPayment extends IBaseType {
  merchantId: ObjectId;
  customerId: ObjectId;
  caseId: ObjectId;
  type: PaymentType;
  amount: number;
  amountPaid: number;
  status: PaymentStatus;
  receiptUrl: string;
  reference: string;
  provider: string;
  paymentUrl: string;
  confirmedAt: Date;
  paidAt: Date;
  verifiedBy?: ObjectId;
  verifiedAt?: Date;
  rejectionReason?: string;
}
