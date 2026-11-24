import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';

import { joinPipelineQuery } from '@on/helpers/search';
import { ServiceResponse } from '@on/utils/types';

import { Case } from '../case/model/case.model';
import { CaseRepository } from '../case/repository/case.repository';
import { CaseStatus, RecoveryMode } from '../case/types/index.interface';

import { CreatePlanDto, TrancheType } from './dto/plan.dto';
import { QueryPaymentDto, QueryPaymentPlanDto } from './dto/query.dto';
import { getInstallmentCount, getInstallmentDueDate } from './helpers';
import { PaymentInstallment } from './model/payment-installment.model';
import { PaymentPlan } from './model/payment-plan.model';
import { PaymentInstallmentRepository } from './repository/payment-installment.repository';
import { PaymentPlanRepository } from './repository/payment-plan.repository';
import { PaymentRepository } from './repository/payment.repository';
import { PaymentFrequency, PaymentPlanStatus } from './types/index.interface';

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly cases: CaseRepository,
    private readonly payment: PaymentRepository,
    private readonly plan: PaymentPlanRepository,
    private readonly installment: PaymentInstallmentRepository,
  ) {}

  async find(query: QueryPaymentDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const joinQuery = joinPipelineQuery({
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

    const joinQuery = joinPipelineQuery({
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
}
