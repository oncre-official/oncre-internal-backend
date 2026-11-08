import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

import { CallOutcome } from './index.interface';

export interface ICallLog extends IBaseType {
  caseId: ObjectId;
  callId: ObjectId;
  merchantId: ObjectId;
  customerId: ObjectId;
  agentId: ObjectId;
  attemptNumber: number;
  day: number;
  outcome: CallOutcome;
  note: string;
  attemptedAt: Date;
  meta: Record<string, any>;
}
