import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

export enum DisputeStatus {
  OPEN = 'OPEN',
  APPROVED = 'APPROVED',
  RESOLVED = 'RESOLVED',
  ESCALATED = 'ESCALATED',
}

export interface IDispute extends IBaseType {
  caseId: ObjectId;
  callId: ObjectId;
  merchantId: ObjectId;
  customerId: ObjectId;
  outcomeId: ObjectId;
  note: string;
  disputedAmount: number;
  status: DisputeStatus;

  approvedAt?: Date;
  approvedBy?: ObjectId;

  resolvedAt?: Date;
  resolvedBy?: ObjectId;

  escalatedAt?: Date;
  escalatedBy?: ObjectId;
}
