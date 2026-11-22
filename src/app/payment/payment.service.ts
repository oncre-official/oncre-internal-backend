import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { UserStatus } from '@on/enum';
import { joinSearchQuery } from '@on/helpers/search';
import { ServiceResponse } from '@on/utils/types';

import { Case } from '../case/model/case.model';
import { CaseRepository } from '../case/repository/case.repository';
import { CaseStatus, RecoveryMode } from '../case/types/index.interface';
import { MerchantRepository } from '../merchant/repository/merchant.repository';
import { UserRepository } from '../user/repository/user.repository';

import { CreatePlanDto, TrancheType } from './dto/plan.dto';
import { QueryPaymentDto, QueryPaymentPlanDto } from './dto/query.dto';
import { getInstallmentCount, getInstallmentDueDate } from './helpers';
import { PaymentInstallment } from './model/payment-installment.model';
import { PaymentPlan } from './model/payment-plan.model';
import { Payment } from './model/payment.model';
import { PaymentInstallmentRepository } from './repository/payment-installment.repository';
import { PaymentPlanRepository } from './repository/payment-plan.repository';
import { PaymentRepository } from './repository/payment.repository';
import { InstallmentPaymentStatus, PaymentFrequency, PaymentPlanStatus, PaymentStatus } from './types/index.interface';

import type { Request } from 'express';

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly user: UserRepository,
    private readonly cases: CaseRepository,
    private readonly payment: PaymentRepository,
    private readonly plan: PaymentPlanRepository,
    private readonly merchant: MerchantRepository,
    private readonly installment: PaymentInstallmentRepository,
  ) {}

  async find(query: QueryPaymentDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const joinQuery = joinSearchQuery({
      search,
      fields: [],
      query,
      joins: [],
    });

    const strategies = {
      search: () => this.payment.aggregateAndCount(joinQuery, { aggregate: { skip, limit } }),
      normal: () =>
        this.payment.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [],
          sort: { createdAt: -1 },
        }),
    };

    const data = search ? await strategies.search() : await strategies.normal();

    return { data, message: 'payments successfully fetched' };
  }

  async findPlan(query: QueryPaymentPlanDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const joinQuery = joinSearchQuery({
      search,
      fields: [],
      query,
      joins: [],
    });

    const strategies = {
      search: () => this.plan.aggregateAndCount(joinQuery, { aggregate: { skip, limit } }),
      normal: () =>
        this.plan.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [{ path: 'installments' }],
          sort: { createdAt: -1 },
        }),
    };

    const data = search ? await strategies.search() : await strategies.normal();

    return { data, message: 'payments plan successfully fetched' };
  }

  async listInstallments(caseId: string): Promise<ServiceResponse<PaymentInstallment[]>> {
    const data = await this.installment.find({ caseId: caseId }, { sort: { due_date: 1 } });

    return { data, message: 'Installments successfully fetched' };
  }

  async createPlan(payload: CreatePlanDto): Promise<ServiceResponse<PaymentPlan>> {
    const { caseId, type, value } = payload;

    const installmentCount = getInstallmentCount(type, value);

    const existingCase = await this.cases.findOne({ caseId });
    if (!existingCase) throw new NotFoundException('Case not found');

    if (existingCase.recoveryMode === RecoveryMode.PAYMENT_PLAN)
      throw new BadRequestException('Case already on payment plan');
    if (existingCase.status === CaseStatus.COMPLETED) throw new BadRequestException('Case already completed');

    const existingPlan = await this.plan.findOne({ caseId, status: PaymentPlanStatus.ACTIVE });
    if (existingPlan) throw new ConflictException('An active payment plan already exists for this case');

    const totalAmount = existingCase?.outstandingBalance || existingCase.amount;
    const installmentAmount = Math.ceil(totalAmount / installmentCount);

    const plan = await this.plan.create({
      caseId,
      total_amount: totalAmount,
      total_paid: 0,
      frequency: type === TrancheType.Month ? PaymentFrequency.CUSTOM : PaymentFrequency.WEEKLY,
      status: PaymentPlanStatus.ACTIVE,
    });

    for (let i = 0; i < installmentCount; i++) {
      const dueDate = getInstallmentDueDate(type, i);

      await this.installment.create({
        planId: plan._id,
        caseId,
        amount: installmentAmount,
        amount_paid: 0,
        due_date: dueDate,
      });
    }

    await this.cases.updateOne(
      { caseId },
      {
        $set: {
          recovery_mode: 'PAYMENT_PLAN',
          payment_plan_id: plan._id,
          is_paused: true,
        },
      },
    );

    // await Promise.all([
    //   this.caseMessage.cancel(existingCase, 'Payment plan created'),
    //   this.caseCall.cancel(existingCase, 'Payment plan created'),
    //   this.scheduleMessages(existingCase),
    // ]);

    return { data: plan, message: `Payment plan created successfully` };
  }

  /**
   * UTILITY METHODS
   */

  async createPaymentLink(existingCase: Case, amount: number) {
    const { caseId } = existingCase;

    this.logger.log(`This is the ${caseId}`);

    // const paymentPayload: IInitializePayment = {
    //   email: 'yoyoplenty@gmail.com',
    //   amount: amount * 100 || existingCase.amount * 100,
    //   reference: ref,
    //   metadata: { caseId },
    // };

    // // const { paymentUrl, reference } = await this.paystack.initiatePayment(paymentPayload);

    await this.payment.create({
      caseId,
      amount,
    });

    // return { paymentUrl, reference };

    return null;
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

    const theCase = await this.cases.findOne({ caseId });

    await this.payment.updateOne(
      { reference },
      {
        amount_paid: totalPaid,
        status,
        paid_at: new Date(),
      },
    );

    if (status === PaymentStatus.PAID) {
      await this.cases.updateOne(
        { caseId },
        {
          $set: {
            status: CaseStatus.COMPLETED,
            is_paused: true,
            completed_at: new Date(),
          },
        },
      );

      // await Promise.all([
      //   this.caseMessage.cancel(theCase, 'Payment completed'),
      //   this.caseCall.cancel(theCase, 'Payment completed'),
      // ]);
    }

    return;
  }

  private async completeActivationPayment(payment: Payment, amountPaid: number): Promise<void> {
    if (payment.status === PaymentStatus.PAID) return;

    await this.payment.updateOne(
      { reference: payment.reference },
      { amount_paid: amountPaid, status: PaymentStatus.PAID, paid_at: new Date() },
    );

    const merchant = await this.merchant.findOne({ merchantId: payment.merchantId });

    // Merchants created by sales/field-agent staff need admin approval too — if it's still
    // pending, hold off activating; MerchantService#approve completes it once approved.

    await this.merchant.updateOne({ merchantId: payment.merchantId }, { activated: true, activated_at: new Date() });
    if (merchant?.userId) await this.user.updateOne({ _id: merchant.userId }, { status: UserStatus.ACTIVE });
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
          status: CaseStatus.COMPLETED,
          recovery_mode: RecoveryMode.COMPLETED,
          is_paused: true,
          completed_at: new Date(),
        },
      },
    );

    // await Promise.all([
    //   this.caseMessage.cancel(theCase, 'Payment completed'),
    //   this.caseCall.cancel(theCase, 'Payment completed'),
    // ]);
  }

  private calculateCommission(amount: number, rate: number): number {
    return Number(((amount * rate) / 100).toFixed(2));
  }
}
