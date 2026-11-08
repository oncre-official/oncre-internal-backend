import { Case } from '@on/app/case/model/case.model';

import { Call } from '../model/call.model';

export enum CallScheduleStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  AVAILABLE = 'AVAILABLE',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

export enum CallOutcome {
  NO_ANSWER = 'NO_ANSWER',
  PROMISE_TO_PAY = 'PROMISE_TO_PAY',
  PART_PAYMENT_AGREED = 'PART_PAYMENT_AGREED',
  WRONG_NUMBER = 'WRONG_NUMBER',
}

export interface IHandleOutcome {
  call: Call;
  case: Case;
  outcome: CallOutcome;
}
