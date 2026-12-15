import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { CaseRepository } from '@on/app/case/repository/case.repository';
import { MessageRepository } from '@on/app/message/repository/message.repository';
import { buildInstallmentReminderMessage } from '@on/app/payment/helpers/message';
import { PaymentInstallment } from '@on/app/payment/model/payment-installment.model';
import { PaymentService } from '@on/app/payment/payment.service';
import { PaymentInstallmentRepository } from '@on/app/payment/repository/payment-installment.repository';
import { PaymentPlanRepository } from '@on/app/payment/repository/payment-plan.repository';
import {
  InstallmentPaymentStatus,
  PaymentGenerationStatus,
  PaymentPlanStatus,
} from '@on/app/payment/types/index.interface';

@Injectable()
export class PaymentPlanService {
  private readonly logger = new Logger(PaymentPlanService.name);

  constructor(
    private readonly cases: CaseRepository,
    private readonly message: MessageRepository,
    private readonly paymentService: PaymentService,
    private readonly plan: PaymentPlanRepository,
    private readonly installment: PaymentInstallmentRepository,
  ) {}

  @Cron(CronExpression.EVERY_WEEKEND)
  async generateUpcomingPaymentLinks() {
    const now = new Date();

    const cutoff = new Date();
    cutoff.setHours(cutoff.getHours() + 24);

    const installments = await this.installment.aggregate([
      {
        $match: {
          generationStatus: PaymentGenerationStatus.NOT_GENERATED,
          status: InstallmentPaymentStatus.PENDING,
          dueDate: { $lte: cutoff, $gte: now },
        },
      },
      { $lookup: { from: 'payment_plans', localField: 'planId', foreignField: '_id', as: 'plan' } },
      { $unwind: '$plan' },
      { $match: { 'plan.status': PaymentPlanStatus.ACTIVE } },
    ]);

    this.logger.log(`Found ${installments.length} installments requiring payment links`);

    for (const installment of installments) {
      try {
        await this.processInstallment(installment);
      } catch (error: any) {
        this.logger.error(`Failed processing installment ${installment.installmentId}`, error.stack);
      }
    }
  }

  private async processInstallment(installment: PaymentInstallment) {
    const plan = await this.plan.findOne({ _id: installment.planId, status: PaymentPlanStatus.ACTIVE });
    if (!plan) {
      this.logger.warn(`Skipping installment ${String(installment._id)}: payment plan is not active`);
      return;
    }

    const caseDoc = await this.cases.findOne({ caseId: installment.caseId });
    if (!caseDoc) throw new NotFoundException(`Case not found: ${String(installment.caseId)}`);

    const payment = await this.paymentService.createPaymentLink(caseDoc, installment.amount);

    await this.installment.updateOne(
      {
        _id: installment._id,
        generationStatus: PaymentGenerationStatus.NOT_GENERATED,
        status: InstallmentPaymentStatus.PENDING,
      },
      {
        $set: {
          paymentUrl: payment.paymentUrl,
          reference: payment.reference,
          generationStatus: PaymentGenerationStatus.GENERATED,
        },
      },
    );

    const body = buildInstallmentReminderMessage(installment);
    console.log(body);

    //TODO SEND MESSAGE
  }
}
