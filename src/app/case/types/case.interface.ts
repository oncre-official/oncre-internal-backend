import { ObjectId } from 'mongodb';

import { Product } from '@on/app/merchant/types/index.interface';
import { IBaseType } from '@on/utils/types';

import {
  CallOutcome,
  CaseSource,
  CaseStatus,
  ICaseAssetDetails,
  ICaseFlags,
  ICaseGuarantor,
  ICaseRecoverySchedule,
  NigerianZone,
  RecoveryClassification,
  RecoveryMode,
  RecoveryState,
} from './index.interface';

export interface ICase extends IBaseType {
  caseId: string;
  merchantId: ObjectId;
  customerId: ObjectId;

  classification: RecoveryClassification;
  schedule: ICaseRecoverySchedule;
  zone: NigerianZone;

  outstandingBalance: number;
  amountPaid: number;
  amount: number;

  dueDate: Date;
  debtAge: number;
  lastPaymentDate?: Date;
  loanStartDate?: Date;

  product: Product;
  description: string;

  paymentAccount: string;
  paymentBank?: string;
  guarantors?: ICaseGuarantor[];
  comment: string;

  status: CaseStatus;
  recoveryState?: RecoveryState;
  prevRecoveryState?: RecoveryState;
  recoveryStateUpdatedAt?: Date;

  nextAction: string;
  nextActionAt: Date;
  agentId: ObjectId;
  supervisorId: ObjectId;

  source: CaseSource;
  batchId: string;
  tag: {
    campaign?: string;
    product?: string;
    location?: string;
    debtAage?: string;
  };

  flags?: ICaseFlags;
  assetDetails?: ICaseAssetDetails;
  priorRecoveryAttempts?: string;
  supportingDocuments?: string[];

  recoveryMode?: RecoveryMode;
  paymentPlanId?: string;

  paused: boolean;
  hold?: boolean;
  holdUntil?: Date;
  pauseReason?: string;
  pausedAt?: Date;
  pausedAtDay?: number;
  pausedAtLevel?: number;

  activatedAt?: Date;
  recoveredAt?: Date;
  closedAt?: Date;

  programmeStartAt?: Date;
  lastContactAt?: Date;
  identityConfirmedAt?: Date;
  lastOutcome?: CallOutcome;
  lastOutcomeAt?: Date;

  editedBy?: ObjectId;
  editedAt?: Date;
}
