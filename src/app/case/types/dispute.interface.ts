import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

export enum DisputeStatus {
  OPEN = 'OPEN',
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
  status: DisputeStatus;
  resolvedAt: Date;
  escalatedAt: Date;
  resolvedBy: ObjectId;
  escalatedBy: ObjectId;
}
