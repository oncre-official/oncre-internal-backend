import { Injectable, Logger } from '@nestjs/common';

import { OUTCOME_TEMPLATES, OutcomeTemplateId, renderOutcomeTemplate } from '@on/app/call/helpers/outcome-template';
import { CaseRepository } from '@on/app/case/repository/case.repository';
import { CustomerRepository } from '@on/app/customer/repository/customer.repository';
import { MerchantRepository } from '@on/app/merchant/repository/merchant.repository';
import {
  findTemplate,
  IActivateMessageValues,
  IRecoveryMessageValues,
  renderTemplate,
} from '@on/app/message/helpers/template';
import { Message } from '@on/app/message/model/message.model';
import { MessageType } from '@on/app/message/types/index.interface';
import { config } from '@on/config';
import { TermiiService } from '@on/services/termii/service';
import { SMSResultResponse } from '@on/services/termii/type';

const MONEY_KEYS = ['AMOUNT', 'RECEIVED_AMOUNT', 'NEXT_AMOUNT', 'REMAINING_BALANCE'];

const formatNaira = (value: unknown): string => Number(value).toLocaleString('en-NG');

interface PreparedSms {
  phone: string;
  content: string;
}

@Injectable()
export class MessageHelperService {
  private readonly logger = new Logger(MessageHelperService.name);

  constructor(
    private readonly cases: CaseRepository,
    private readonly termii: TermiiService,
    private readonly customer: CustomerRepository,
    private readonly merchant: MerchantRepository,
  ) {}

  async sendMessage(message: Message): Promise<SMSResultResponse> {
    const [recoveryCase, customer, merchant] = await Promise.all([
      this.cases.findById(message.caseId),
      this.customer.findById(message.customerId),
      this.merchant.findById(message.merchantId),
    ]);

    if (!recoveryCase || !customer) throw new Error('Recovery case, customer or merchant not found');

    const prepared =
      message.type === MessageType.OUTCOME
        ? this.prepareOutcome(message, recoveryCase, customer)
        : this.prepareScheduled(message, recoveryCase, customer, merchant);

    if (!prepared) this.logger.log('Unable to generate template');
    if (!prepared?.phone) throw new Error(`No recipient phone for message on case ${recoveryCase.caseId}`);

    const { phone, content } = prepared;

    return await this.termii.sendSMS(phone, content, { senderId: 'OnCRE', channel: 'generic' });
  }

  /**
   * PRIVATE METHODS
   */

  private prepareScheduled(message: Message, recoveryCase, customer, merchant): PreparedSms | null {
    const template: any = findTemplate(message.type, message?.day);
    if (!template?.content) {
      this.logger.warn(`No template for type=${message.type} day=${message?.day} — skipping`);
      return null;
    }

    let values: IRecoveryMessageValues | IActivateMessageValues;
    let phone: string;

    switch (message.type) {
      case MessageType.ACTIVATION:
        values = {
          amount: formatNaira(recoveryCase.outstandingBalance),
          caseId: String(recoveryCase.caseId),
          merchantName: merchant.name,
        };
        phone = merchant.phone;
        break;
      default:
        values = {
          customerName: customer.name,
          outstandingBalance: formatNaira(recoveryCase.outstandingBalance),
          caseId: String(recoveryCase.caseId),
          merchantName: merchant.name,
        };
        phone = customer.phone;
        break;
    }

    return { phone, content: renderTemplate(template.content, values) };
  }

  private prepareOutcome(message: Message, recoveryCase, customer): PreparedSms | null {
    const templateId = message.meta?.templateId as OutcomeTemplateId;

    const template = templateId && OUTCOME_TEMPLATES[templateId];
    if (!template) throw new Error(`Unknown or missing outcome template "${templateId}" on message`);

    const skip = (reason: string) => {
      this.logger.warn(`Outcome ${templateId} on case ${recoveryCase.caseId} skipped: ${reason}`);
      return null;
    };

    if (template.requiresVerifiedRecipient && !customer.isPhoneVerified) return skip('recipient not verified');

    if (recoveryCase.isPaused && !template.allowWhilePaused) return skip('case is paused');
    if (recoveryCase.isClosed && !template.allowWhenClosed) return skip('case is closed');

    const payload = { ...(message.meta?.templateData ?? {}) };

    for (const key of MONEY_KEYS) {
      if (payload[key] !== undefined && payload[key] !== '') payload[key] = formatNaira(payload[key]);
    }

    const data: Record<string, string | number> = {
      CASE_ID: String(recoveryCase.caseId),
      FIRST_NAME: customer.name?.trim().split(/\s+/)[0],
      OFFICIAL_NUMBER: config.app.officialNumber,
      PORTAL_URL: config.app.webBaseUrl,
      REMAINING_BALANCE: formatNaira(recoveryCase.outstandingBalance),
      ...payload,
    };

    const { body } = renderOutcomeTemplate(templateId, data);

    return { phone: customer.phone, content: body };
  }
}
