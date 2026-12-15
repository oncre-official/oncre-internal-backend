export type OutcomeTemplateId =
  | 'M02'
  | 'M03'
  | 'M04'
  | 'M05'
  | 'M06'
  | 'M07'
  | 'M08'
  | 'M09'
  | 'M10'
  | 'M11'
  | 'M13'
  | 'M14'
  | 'M15'
  | 'M17'
  | 'M18'
  | 'M20'
  | 'M22';

export interface OutcomeTemplate {
  id: OutcomeTemplateId;
  status: 'EXISTING' | 'PROPOSED';
  requiresVerifiedRecipient: boolean;
  allowWhilePaused: boolean;
  allowWhenClosed: boolean;
  emailSubject: string;
  body: string;
}

export interface OutcomeTemplateResponse {
  subject: string;
  body: string;
}

export const OUTCOME_TEMPLATES: Record<OutcomeTemplateId, OutcomeTemplate> = {
  M02: {
    id: 'M02',
    status: 'EXISTING',
    requiresVerifiedRecipient: false,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Case [CASE_ID]',
    body:
      'Hello. OnCRE has tried to reach you regarding Case [CASE_ID]. You can return our call on [OFFICIAL_NUMBER] or ' +
      'securely contact us at [PORTAL_URL]. If this is not for you, please tell us.',
  },
  M03: {
    id: 'M03',
    status: 'EXISTING',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Payment Commitment, Case [CASE_ID]',
    body:
      'As discussed, we have recorded your commitment of [AMOUNT] for [DATE] on Case [CASE_ID]. If anything changes, ' +
      'please contact OnCRE using [OFFICIAL_NUMBER] or [PORTAL_URL].',
  },
  M04: {
    id: 'M04',
    status: 'EXISTING',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Payment Reminder, Case [CASE_ID]',
    body:
      'Reminder: the agreed payment of [AMOUNT] for Case [CASE_ID] is due on [DATE]. If you have paid, please disregard ' +
      'this reminder while we confirm it. Contact us if you need to discuss the arrangement.',
  },
  M05: {
    id: 'M05',
    status: 'EXISTING',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Payment Update, Case [CASE_ID]',
    body:
      'We have not yet confirmed the payment expected on [DATE] for Case [CASE_ID]. If you have paid, please share the ' +
      'payment reference securely. Otherwise, contact us to discuss the next step.',
  },
  M06: {
    id: 'M06',
    status: 'EXISTING',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Repayment Request Received, Case [CASE_ID]',
    body:
      'We received your repayment proposal for Case [CASE_ID]. It is being reviewed and has not yet been approved. We ' +
      'will update you once a decision is available.',
  },
  M07: {
    id: 'M07',
    status: 'EXISTING',
    requiresVerifiedRecipient: true,
    allowWhilePaused: true,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Your Concern, Case [CASE_ID]',
    body:
      'Your concern about Case [CASE_ID] has been recorded. Our team is reviewing it. We will contact you with an update ' +
      'through an appropriate channel.',
  },
  M08: {
    id: 'M08',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: true,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Payment Report Received, Case [CASE_ID]',
    body:
      'We have received your report of a payment for Case [CASE_ID]. We are checking the records and will update you. ' +
      'Please keep your payment reference.',
  },
  M09: {
    id: 'M09',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Payment Received, Case [CASE_ID]',
    body:
      'OnCRE confirms receipt of [RECEIVED_AMOUNT] for Case [CASE_ID]. The recorded remaining balance is ' +
      '[REMAINING_BALANCE]. You can check your account at [PORTAL_URL].',
  },
  M10: {
    id: 'M10',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Repayment Request Update, Case [CASE_ID]',
    body:
      'Your repayment request for Case [CASE_ID] has been approved for review and acceptance. Please check the agreed ' +
      'amounts and dates securely at [PORTAL_URL]. The plan starts only after your acceptance.',
  },
  M11: {
    id: 'M11',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Repayment Request Update, Case [CASE_ID]',
    body:
      'We have reviewed your repayment request for Case [CASE_ID], but the proposed terms were not approved. Please ' +
      'contact our adviser on [OFFICIAL_NUMBER] to discuss available alternatives.',
  },
  M13: {
    id: 'M13',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: true,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Review Update, Case [CASE_ID]',
    body:
      'Your concern on Case [CASE_ID] is still being reviewed. We will update you when the relevant records have been ' +
      'checked.',
  },
  M14: {
    id: 'M14',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Callback Scheduled, Case [CASE_ID]',
    body:
      'OnCRE has scheduled your requested callback for [CALLBACK_DATE_TIME] regarding Case [CASE_ID]. If you need to ' +
      'change the time, contact [OFFICIAL_NUMBER].',
  },
  M15: {
    id: 'M15',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: true,
    allowWhenClosed: true,
    emailSubject: 'OnCRE — Case Settled, [CASE_ID]',
    body:
      'We confirm your payment has been verified and Case [CASE_ID] is now settled under the approved terms. Your ' +
      'confirmation is available through [PORTAL_URL]. Thank you.',
  },
  M17: {
    id: 'M17',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Payment Received, Case [CASE_ID]',
    body:
      'We confirm receipt of [RECEIVED_AMOUNT] on Case [CASE_ID]. Your next agreed payment of [NEXT_AMOUNT] is due on ' +
      '[NEXT_DATE].',
  },
  M18: {
    id: 'M18',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: true,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Payment Reference Needed, Case [CASE_ID]',
    body:
      'We have not matched the payment you reported for Case [CASE_ID]. Please share your payment reference securely at ' +
      '[PORTAL_URL], or contact [OFFICIAL_NUMBER] for assistance.',
  },
  M20: {
    id: 'M20',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Case [CASE_ID]',
    body:
      'We have noted your position concerning Case [CASE_ID]. If you would like to clarify the account or discuss an ' +
      'available option, contact OnCRE on [OFFICIAL_NUMBER].',
  },
  M22: {
    id: 'M22',
    status: 'PROPOSED',
    requiresVerifiedRecipient: true,
    allowWhilePaused: false,
    allowWhenClosed: false,
    emailSubject: 'OnCRE — Case [CASE_ID]',
    body:
      'Hello [FIRST_NAME]. OnCRE can review information or a repayment proposal for Case [CASE_ID] if you wish to ' +
      'discuss it. Please visit [PORTAL_URL] or contact [OFFICIAL_NUMBER].',
  },
};

export function renderOutcomeTemplate(
  templateId: OutcomeTemplateId,
  data: Record<string, any>,
): OutcomeTemplateResponse {
  const template = OUTCOME_TEMPLATES[templateId];
  if (!template) throw new Error(`Unknown outcome template ${templateId}`);

  const fill = (text: string): string =>
    text.replace(/\[([A-Z_]+)\]/g, (_, key: string) => {
      const value = data[key];

      if (value === undefined || value === null || value === '')
        throw new Error(`Template ${templateId} is missing value for [${key}]`);

      return value;
    });

  return {
    subject: fill(template.emailSubject),
    body: fill(template.body),
  };
}
