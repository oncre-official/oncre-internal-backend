import { Injectable, Logger } from '@nestjs/common';

import { QoreIdService } from '@on/services/qoreid/service';

import {
  IBusinessCheckRequest,
  IBusinessCheckResult,
  IBvnCheckRequest,
  IBvnCheckResult,
  IFaceCheckRequest,
  IFaceCheckResult,
  IKycPersonName,
  IKycProvider,
  INinCheckRequest,
  INinCheckResult,
  KycProviderName,
} from '../type';

function cleanName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;

  const trimmed = value.trim().replace(/\s+/g, ' ');

  return trimmed ? trimmed.toUpperCase() : undefined;
}

// qoreid wants names on every NIN call. for a lookup we send these and ignore the match
const LOOKUP_NAME = 'ONCRE';

// verified if the record exists. with matchNames the first and last name have to match too
export function parseQoreIdNin(response: any, matchNames = true): INinCheckResult {
  const provider = KycProviderName.QOREID;
  const record = response?.nin ?? {};
  const check = response?.summary?.nin_check ?? {};
  const providerReference = response?.id !== undefined ? String(response.id) : undefined;

  const firstName = cleanName(record.firstname);
  const middleName = cleanName(record.middlename);
  const lastName = cleanName(record.lastname);

  // our placeholder names never match, so don't trust the status on a lookup
  const completed = !matchNames || response?.status?.status === 'verified';
  const namesMatch =
    !matchNames ||
    check.status === 'EXACT_MATCH' ||
    (check.fieldMatches?.firstname === true && check.fieldMatches?.lastname === true);

  if (!completed || !firstName || !lastName) {
    return { provider, verified: false, providerReference, failureReason: 'NIN record not found' };
  }

  if (!namesMatch) {
    return { provider, verified: false, providerReference, failureReason: 'Name does not match the NIN record' };
  }

  const name: IKycPersonName = {
    firstName,
    middleName,
    lastName,
    fullName: [firstName, middleName, lastName].filter(Boolean).join(' '),
  };

  return { provider, verified: true, name, providerReference };
}

// turns 2348012345678, +2348012345678 or 8012345678 into 08012345678
export function normalizeNgPhone(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;

  const digits = String(value).replace(/\D/g, '');
  if (digits.startsWith('234') && digits.length === 13) return `0${digits.slice(3)}`;
  if (digits.length === 10) return `0${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return digits;

  return undefined;
}

// verified just means the BVN exists. we do the name check ourselves
export function parseQoreIdBvn(response: any): IBvnCheckResult {
  const provider = KycProviderName.QOREID;
  const record = response?.bvn ?? {};
  const providerReference = response?.id !== undefined ? String(response.id) : undefined;

  const firstName = cleanName(record.firstname);
  const middleName = cleanName(record.middlename);
  const lastName = cleanName(record.lastname);

  if (!firstName || !lastName) {
    return { provider, verified: false, providerReference, failureReason: 'BVN record not found' };
  }

  return {
    provider,
    verified: true,
    providerReference,
    name: {
      firstName,
      middleName,
      lastName,
      fullName: [firstName, middleName, lastName].filter(Boolean).join(' '),
    },
    phone: normalizeNgPhone(pick(record, 'phone', 'phone1', 'phoneNumber', 'phone_number', 'phone2')),
  };
}

// min score to count as a match when qoreid only gives us a score
const FACE_MATCH_MIN_SCORE = 80;

export function parseQoreIdFace(response: any): IFaceCheckResult {
  const provider = KycProviderName.QOREID;
  const providerReference = response?.id !== undefined ? String(response.id) : undefined;
  const check = response?.summary?.face_verification_check ?? response?.summary?.face_check ?? {};

  const rawScore = pick(check, 'match_score', 'matchScore', 'confidence', 'score');
  const score = rawScore === undefined ? undefined : Number(rawScore);

  const matched =
    check.match === true ||
    cleanName(check.status) === 'EXACT_MATCH' ||
    (score !== undefined && !Number.isNaN(score) && score >= FACE_MATCH_MIN_SCORE);

  if (!matched) {
    return { provider, verified: false, score, providerReference, failureReason: "Face doesn't match BVN records" };
  }

  return { provider, verified: true, score, providerReference };
}

function pick(record: any, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = record?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }

  return undefined;
}

// verified only if the company exists and is ACTIVE on CAC
export function parseQoreIdCac(response: any, regNumber: string): IBusinessCheckResult {
  const provider = KycProviderName.QOREID;
  const record = response?.cac ?? response?.data?.cac ?? {};
  const providerReference = response?.id !== undefined ? String(response.id) : undefined;

  const legalName = cleanName(pick(record, 'companyName', 'company_name', 'name'));
  // rcNumber can be a string or a number
  const rawRcNumber = pick(record, 'rcNumber', 'rc_number', 'registrationNumber');
  const registrationNumber =
    cleanName(typeof rawRcNumber === 'number' ? String(rawRcNumber) : rawRcNumber) ?? regNumber;
  const registerStatus = cleanName(pick(record, 'status', 'companyStatus', 'company_status'));

  const completed = cleanName(response?.status?.status) === 'VERIFIED';

  if (!completed || !legalName) {
    return { provider, verified: false, providerReference, failureReason: 'Business record not found' };
  }

  if (registerStatus !== 'ACTIVE') {
    return {
      provider,
      verified: false,
      providerReference,
      failureReason: `Business is ${registerStatus ?? 'not active'} on CAC`,
    };
  }

  return { provider, verified: true, business: { legalName, registrationNumber }, providerReference };
}

@Injectable()
export class QoreIdKycAdapter implements IKycProvider {
  readonly name = KycProviderName.QOREID;

  private readonly logger = new Logger(QoreIdKycAdapter.name);

  constructor(private readonly qoreId: QoreIdService) {}

  async verifyNin(request: INinCheckRequest): Promise<INinCheckResult> {
    const isLookup = !request.firstName || !request.lastName;
    const response = await this.qoreId.verifyNin(request.nin, {
      firstname: isLookup ? LOOKUP_NAME : request.firstName!.trim(),
      lastname: isLookup ? LOOKUP_NAME : request.lastName!.trim(),
    });

    return parseQoreIdNin(response, !isLookup && !request.recordOnly);
  }

  async verifyBvn(request: IBvnCheckRequest): Promise<IBvnCheckResult> {
    const response = await this.qoreId.verifyBvn(request.bvn, {
      firstname: request.firstName.trim(),
      lastname: request.lastName.trim(),
    });

    return parseQoreIdBvn(response);
  }

  async verifyFace(request: IFaceCheckRequest): Promise<IFaceCheckResult> {
    const response = await this.qoreId.verifyFaceWithBvn({ idNumber: request.bvn, photoBase64: request.selfie });
    const result = parseQoreIdFace(response);

    if (!result.verified && result.score === undefined) {
      this.logger.warn(
        `Unreadable QoreID face reply. summary fields: [${Object.keys(response?.summary ?? {}).join(', ')}]`,
      );
    }

    return result;
  }

  async verifyBusiness(request: IBusinessCheckRequest): Promise<IBusinessCheckResult> {
    const response = await this.qoreId.verifyCac(request.regNumber);
    const result = parseQoreIdCac(response, request.regNumber);

    // log only the field names, not the values
    if (!result.verified && result.failureReason === 'Business record not found') {
      this.logger.warn(
        `Unreadable QoreID CAC reply. Top-level fields: [${Object.keys(response ?? {}).join(', ')}], ` +
          `cac fields: [${Object.keys(response?.cac ?? {}).join(', ')}], status: ${JSON.stringify(response?.status?.status)}`,
      );
    }

    return result;
  }
}
