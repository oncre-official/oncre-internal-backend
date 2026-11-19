import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

import { CallDisposition } from './index.interface';

export interface ISwitchedOffDetails {
  betterTimeToCall?: Date;
  alternateNumber?: string;
  alternateEmail?: string;
}

export interface IWrongNumberDetails {
  respondent: Record<string, any>;
  knowsDebtor: boolean;
  offeredNumber?: string;
}

export interface ICallLog extends IBaseType {
  caseId: ObjectId;
  callId: ObjectId;
  merchantId: ObjectId;
  customerId: ObjectId;
  agentId: ObjectId;
  attemptNumber: number;
  day: number;
  disposition: CallDisposition;
  identityConfirmed: boolean;
  reasonNothingAgreed: string;
  switchedOffDetails: ISwitchedOffDetails;
  wrongNumberDetails: IWrongNumberDetails;
  note: string;
  attemptedAt: Date;
  meta: Record<string, any>;
}
