import { MessageType } from '../types/index.interface';

export interface IMessageTemplate {
  type: MessageType;
  title: string;
  content: string;
  day?: number;
  priority?: number;
}

export interface IRecoveryMessageValues {
  customerName: string;
  outstandingBalance: string;
  caseId: string | number;
  merchantName: string;
}

export interface IActivateMessageValues {
  amount?: string;
  caseId?: string | number;
  merchantName?: string;
}

const appended =
  'Please call 07127099778 or WhatsApp 08164117652 to discuss the next step. If this is incorrect or you have paid, let us know.';

export const MESSAGE_TEMPLATES: IMessageTemplate[] = [
  {
    type: MessageType.ACTIVATION,
    day: 1,
    title: 'Case Activated',
    content:
      "Hello {{merchantName}}, Case {{caseId}} is now active on OnCRE. We have received your portfolio of ₦{{amount}} and our recovery agents are already reaching out to your debtors. We will update you on progress. Let's get you paid. - Team OnCRE",
  },
  {
    type: MessageType.RECOVERY,
    day: 1,
    title: 'Day 1 — Soft Reminder',
    content:
      'Hello {{customerName}}, OnCRE has opened Payment Resolution Case {{caseId}} concerning an outstanding balance of ₦{{outstandingBalance}} with creditor {{merchantName}}. We have been asked to help resolve this payment. ' +
      appended,
  },
  {
    type: MessageType.RECOVERY,
    day: 2,
    title: 'Day 2 — Follow-up',
    content:
      'Hello {{customerName}}, we have not heard from you regarding the ₦{{outstandingBalance}} owed to {{creditorName}}. Kindly call 07127099778 to resolve this. ' +
      appended,
  },
  {
    type: MessageType.RECOVERY,
    day: 7,
    title: 'Day 7 — Firm Reminder',
    content:
      'Hello {{customerName}}, case {{caseId}} is still open with an outstanding of ₦{{outstandingBalance}}. Please make payment or contact us to avoid escalation. ' +
      appended,
  },
  {
    type: MessageType.RECOVERY,
    day: 14,
    title: 'Day 14 — Escalation Notice',
    content:
      'Hello {{customerName}}, this is a final reminder. Your case {{caseId}} (₦{{outstandingBalance}}) will be escalated if unresolved. Call 07127099778. ' +
      appended,
  },
  {
    type: MessageType.RECOVERY,
    day: 22,
    title: 'Day 22 — Pre-legal',
    content:
      'Hello {{customerName}}, case {{caseId}} is approaching legal review. Outstanding: ₦{{outstandingBalance}}. Contact us urgently on 07127099778. ' +
      appended,
  },
  {
    type: MessageType.RECOVERY,
    day: 24,
    title: 'Day 24 — Legal Review',
    content:
      'Hello {{customerName}}, case {{caseId}} (₦{{outstandingBalance}}) is now under legal review. Call 07127099778 immediately to resolve. ' +
      appended,
  },
  {
    type: MessageType.ACTIVATION,
    day: 0,
    title: 'Portfolio Activated',
    content:
      "Hello {{merchantName}},\nCase #{{caseId}} is now active on OnCRE.\nWe've received your portfolio of ₦{{amount}}, and our recovery agents are already reaching out to your debtors.\nWe will update you on progress. Let's get you paid. - Team OnCRE",
  },
  {
    type: MessageType.CASE_CREATED,
    day: 0,
    title: 'Case Opened',
    content:
      'Hello {{customerName}}, OnCRE has opened Payment Resolution Case {{caseId}} concerning an outstanding balance of ₦{{amount}} with creditor {{merchantName}}.\nWe have been asked to help resolve this payment. Please call 07127099778 or WhatsApp 08164117652 to discuss the next step.\nIf this is incorrect or you have paid, let us know.',
  },
];

export function findTemplate(type = MessageType.RECOVERY, day?: number): IMessageTemplate | undefined {
  const matches = MESSAGE_TEMPLATES.filter((t) => t.type === type && (day === undefined || t.day === day));
  if (matches.length <= 1) return matches[0];

  return matches.reduce((best, cur) => ((cur.priority ?? 0) > (best.priority ?? 0) ? cur : best));
}

export function renderTemplate(template: string, vars: IRecoveryMessageValues | IActivateMessageValues): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => {
    const value = vars[key];
    if (value === undefined) throw new Error(`Missing template variable: ${key}`);

    return String(value);
  });
}
