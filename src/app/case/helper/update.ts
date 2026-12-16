import { maskAccountNumber } from '@on/helpers/mask';
import { phoneNationalDigits } from '@on/helpers/phone';

import { UpdateCaseDto } from '../dto/case.dto';
import { CaseStatus, ICaseGuarantor } from '../types/index.interface';

export const CASE_ADMIN_ROLES = ['admin', 'super-admin', 'recovery-admin'];

/** Only admins can change these */
export const ADMIN_ONLY_FIELDS = ['outstandingBalance', 'agentId'];

export const CASE_PAID_STATUSES = [CaseStatus.PAID_IN_FULL_CLOSED, CaseStatus.COMPLETED];

/** Paid, disputed or closed: no more calls should go out */
export const CASE_STOP_STATUSES = [...CASE_PAID_STATUSES, CaseStatus.DISPUTE_REVIEW];

const CASE_FIELDS = ['paymentAccount', 'paymentBank', 'status', 'outstandingBalance', 'agentId'];

const ALWAYS_REQUIRE_REASON = ['status', 'outstandingBalance', 'agentId'];

/** Debtor details live on the customer: payload field -> customer field */
const CUSTOMER_FIELDS = {
  customerName: 'name',
  customerPhone: 'phone',
  customerAlternativePhone: 'alternativePhone',
  customerAddress: 'address',
  stateId: 'stateId',
  lgaId: 'lgaId',
};

const PHONE_FIELDS = ['phone', 'alternativePhone'];

interface CaseChange {
  field: string;
  oldValue: any;
  newValue: any;
}

/** Compares the payload to the saved case and customer, returning only what really changed */
export function getCaseUpdates(caze: any, payload: UpdateCaseDto) {
  const caseUpdate: Record<string, any> = {};
  const customerUpdate: Record<string, any> = {};
  const changes: CaseChange[] = [];
  let requiresReason = false;

  for (const field of CASE_FIELDS) {
    const newValue = payload[field];
    const oldValue = caze[field] ?? null;
    if (newValue === undefined || isSame(oldValue, newValue)) continue;

    const isAccount = field === 'paymentAccount';

    caseUpdate[field] = newValue;
    changes.push({
      field,
      oldValue: isAccount ? maskAccountNumber(oldValue) : oldValue,
      newValue: isAccount ? maskAccountNumber(newValue) : newValue,
    });

    if (ALWAYS_REQUIRE_REASON.includes(field)) requiresReason = true;
    if (['paymentAccount', 'paymentBank'].includes(field) && caze.paymentAccount) requiresReason = true;
  }

  for (const [payloadField, field] of Object.entries(CUSTOMER_FIELDS)) {
    const newValue = payload[payloadField];
    const oldValue = caze.customer?.[field] ?? null;
    if (newValue === undefined) continue;

    // Phones are saved in mixed formats, so 0801... and 234801... are the same number
    const unchanged = PHONE_FIELDS.includes(field)
      ? phoneNationalDigits(oldValue) === phoneNationalDigits(newValue)
      : isSame(oldValue, newValue);
    if (unchanged) continue;

    customerUpdate[field] = newValue;
    changes.push({ field: payloadField, oldValue, newValue });
  }

  if (payload.guarantors) {
    const result = getGuarantorUpdates(caze.guarantors ?? [], payload.guarantors);

    if (result.changes.length) {
      caseUpdate.guarantors = result.guarantors;
      changes.push(...result.changes);
      requiresReason = requiresReason || result.requiresReason;
    }
  }

  return { caseUpdate, customerUpdate, changes, requiresReason };
}

/**
 * The payload is the full list: no `_id` is an addition, a missing `_id` is a removal.
 * An omitted account number or bank keeps the saved one, as the client only sees it masked.
 */
function getGuarantorUpdates(saved: ICaseGuarantor[], incoming: ICaseGuarantor[]) {
  const changes: CaseChange[] = [];
  let requiresReason = false;

  const guarantors = incoming.map((item) => {
    const existing = item._id ? saved.find(({ _id }) => String(_id) === String(item._id)) : undefined;

    const guarantor: ICaseGuarantor = {
      ...(existing && { _id: existing._id }),
      name: item.name,
      address: item.address,
      accountNumber: item.accountNumber === undefined ? existing?.accountNumber : item.accountNumber,
      bankName: item.bankName === undefined ? existing?.bankName : item.bankName,
    };

    const unchanged =
      existing &&
      ['name', 'address', 'accountNumber', 'bankName'].every((field) => isSame(existing[field], guarantor[field]));

    if (!unchanged) {
      changes.push({
        field: 'guarantors',
        oldValue: existing ? describeGuarantor(existing) : null,
        newValue: describeGuarantor(guarantor),
      });

      if (existing) requiresReason = true;
    }

    return guarantor;
  });

  for (const existing of saved) {
    if (incoming.some(({ _id }) => String(_id) === String(existing._id))) continue;

    changes.push({ field: 'guarantors', oldValue: describeGuarantor(existing), newValue: null });
    requiresReason = true;
  }

  return { guarantors, changes, requiresReason };
}

function isSame(oldValue: any, newValue: any): boolean {
  return String(oldValue ?? '') === String(newValue ?? '');
}

function describeGuarantor({ name, address, accountNumber, bankName }: ICaseGuarantor) {
  return { name, address, accountNumber: maskAccountNumber(accountNumber), bankName };
}
