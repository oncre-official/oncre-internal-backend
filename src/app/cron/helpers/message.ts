import { Injectable, Logger } from '@nestjs/common';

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
import { TermiiService } from '@on/services/termii/service';
import { SMSResultResponse } from '@on/services/termii/type';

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

    const template: any = findTemplate(message.type, message?.day);
    if (!template) this.logger.warn(`No recovery template — skipping`);

    console.log(template);

    let values: IRecoveryMessageValues | IActivateMessageValues = {};
    let phone: string;

    switch (message.type) {
      case MessageType.ACTIVATION:
        values = {
          amount: Number(recoveryCase.outstandingBalance).toLocaleString('en-NG'),
          caseId: String(recoveryCase.caseId),
          merchantName: merchant.name,
        };
        phone = merchant.phone;
        break;
      default:
        values = {
          customerName: customer.name,
          outstandingBalance: Number(recoveryCase.outstandingBalance).toLocaleString('en-NG'),
          caseId: String(recoveryCase.caseId),
          merchantName: merchant.name,
        };
        phone = customer.phone;
        break;
    }

    const content = renderTemplate(template?.content, values);

    return await this.termii.sendSMS(phone, content, { senderId: 'OnCRE', channel: 'generic' });
  }
}
