import crypto from 'crypto';

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { config } from '@on/config';

import { Case } from './app/case/model/case.model';
import { CaseRepository } from './app/case/repository/case.repository';
import { PaymentInstallment } from './app/payment/model/payment-installment.model';
import { Payment } from './app/payment/model/payment.model';
import { PaymentInstallmentRepository } from './app/payment/repository/payment-installment.repository';
import { PaymentPlanRepository } from './app/payment/repository/payment-plan.repository';
import { PaymentRepository } from './app/payment/repository/payment.repository';
import { InstallmentPaymentStatus, PaymentPlanStatus, PaymentStatus } from './app/payment/types/index.interface';

import type { Request } from 'express';

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    private readonly cases: CaseRepository,
    private readonly payment: PaymentRepository,
    private readonly plan: PaymentPlanRepository,
    private readonly installment: PaymentInstallmentRepository,
  ) {}

  async handlePaymentWebhook(req: Request) {
    this.logger.log(`Webhook came in, processing payment......`);

    const signature = req.headers['x-paystack-signature'] as string;

    const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);

    const hash = crypto.createHmac('sha512', config.paystack.secretKey).update(body).digest('hex');
    if (hash !== signature) throw new BadRequestException('Invalid signature');

    const event = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (event.event !== 'charge.success') return;

    const { reference, amount } = event.data;

    const amountPaid = amount / 100;

    const installment = await this.installment.findOne({ reference });
    if (installment) return this.processInstallment(installment, amountPaid);

    const payment = await this.payment.findOne({ reference });
    if (payment) return this.processDirect(payment, amountPaid);

    this.logger.log(`Webhook processing completed......`);

    return;
  }

  /**
   * PRIVATE METHODS
   */

  private async processInstallment(installment: PaymentInstallment, amountPaid: number) {
    const { _id, planId, reference, caseId } = installment;

    if (installment.status === InstallmentPaymentStatus.PAID) throw new BadRequestException('Already processed');

    const theCase = await this.cases.findOne({ caseId });

    const totalPaid = installment.amount + amountPaid;
    const status = totalPaid >= installment.amount ? InstallmentPaymentStatus.PAID : InstallmentPaymentStatus.PENDING;

    await this.installment.updateById(_id, {
      amount_paid: totalPaid,
      status,
      paid_at: status === InstallmentPaymentStatus.PAID ? new Date() : null,
    });

    await this.plan.updateOne({ planId }, { $inc: { total_paid: amountPaid } });

    await this.updatePaymentRecord(reference, totalPaid, status);

    await this.completePlan(planId, theCase);

    return;
  }

  private async processDirect(payment: Payment, amountPaid: number) {
    const { reference, caseId } = payment;

    const totalPaid = payment.amountPaid + amountPaid;
    const status = totalPaid >= payment.amount ? PaymentStatus.PAID : PaymentStatus.PARTIAL;

    // const theCase = await this.cases.findOne({ caseId });

    await this.payment.updateOne({ reference }, { amountPaid: totalPaid, status, paid_at: new Date() });

    if (status === PaymentStatus.PAID) {
      await this.cases.updateOne({ caseId }, { $set: { is_paused: true, completed_at: new Date() } });

      //TODO
    }

    return;
  }

  private async updatePaymentRecord(reference: string, amountPaid: number, status: string): Promise<void> {
    const payment = await this.payment.findOne({ reference });
    if (!payment) return;

    await this.payment.updateOne({ reference }, { amount_paid: amountPaid, status, paid_at: new Date() });
  }

  private async completePlan(planId: ObjectId, theCase: Case): Promise<void> {
    const { caseId } = theCase;

    const remaining = await this.installment.count({
      planId: planId,
      status: { $ne: InstallmentPaymentStatus.PAID },
    });

    if (remaining > 0) return;

    await this.plan.updateOne({ planId: planId }, { status: PaymentPlanStatus.COMPLETED });

    await this.cases.updateOne(
      { caseId },
      {
        $set: {
          is_paused: true,
          completed_at: new Date(),
        },
      },
    );

    //TODO
  }
}
