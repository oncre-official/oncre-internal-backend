import { ObjectId } from 'mongodb';

import { RecoveryClassification } from '@on/app/case/types/index.interface';
import { IBaseType } from '@on/utils/types';

import { CallPurpose, CallScheduleStatus } from './index.interface';

export interface ICall extends IBaseType {
  caseId: ObjectId;
  merchantId: ObjectId;
  customerId: ObjectId;
  agentId: ObjectId;
  engine: RecoveryClassification;
  day: number;
  scheduledAt: Date;
  scheduledFor: Date;
  status: CallScheduleStatus;
  attempts: number;
  completedAt?: Date;
  notes?: string;

  purpose?: CallPurpose;
  phoneNumber?: string;
  windowStart?: Date;
  windowEnd?: Date;

  meta?: Record<string, any>;
}
