import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { joinPipelineQuery } from '@on/helpers/search';
import { ServiceResponse } from '@on/utils/types';

import { Case } from '../case/model/case.model';
import { CaseRepository } from '../case/repository/case.repository';
import { CaseStatus, RecoveryMode, RecoveryState } from '../case/types/index.interface';
import { User } from '../user/model/user.model';

import { CreatePlanDto, PlanStatus, TrancheType, UpdatePaymentPlanStatusDto } from './dto/plan.dto';
import { QueryPaymentDto, QueryPaymentPlanDto } from './dto/query.dto';
import { ReconcilePaymentDto } from './dto/reconcillation.dto';
import { getInstallmentCount, getInstallmentDueDate } from './helpers';
import { PaymentPlan } from './model/payment-plan.model';
import { Payment } from './model/payment.model';
import { PaymentInstallmentRepository } from './repository/payment-installment.repository';
import { PaymentPlanRepository } from './repository/payment-plan.repository';
import { PaymentRepository } from './repository/payment.repository';
import { PaymentFrequency, PaymentPlanStatus, PaymentStatus } from './types/index.interface';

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

    const joinPipeline = joinPipelineQuery({
      search,
      fields: [],
      query,
      joins: [
        {
          from: 'customers',
          localField: 'customerId',
          foreignField: '_id',
          as: 'customer',
          searchFields: ['name', 'businessName', 'key'],
        },
        {
          from: 'merchants',
          localField: 'merchantId',
          foreignField: '_id',
          as: 'merchant',
          searchFields: ['classification'],
        },
        {
          from: 'cases',
          localField: 'cases',
          foreignField: '_id',
          as: 'case',
          searchFields: ['classification'],
        },
      ],
    });

    const strategies = {
      search: () => this.payment.aggregateAndCount(joinPipeline, { aggregate: { skip, limit } }),
      normal: () =>
        this.payment.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [{ path: 'customer' }, { path: 'merchant' }, { path: 'case' }],
          sort: { createdAt: -1 },
        }),
    };

    const data = search ? await strategies.search() : await strategies.normal();

    return { data, message: 'payments successfully fetched' };
  }

  async findPlan(query: QueryPaymentPlanDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const joinPipeline = joinPipelineQuery({
      search,
      fields: [],
      query,
      joins: [
        {
          from: 'customers',
          localField: 'customerId',
          foreignField: '_id',
          as: 'customer',
          searchFields: ['name', 'businessName', 'key'],
        },
        {
          from: 'merchants',
          localField: 'merchantId',
          foreignField: '_id',
          as: 'merchant',
          searchFields: ['classification'],
        },
        {
          from: 'cases',
          localField: 'cases',
          foreignField: '_id',
          as: 'case',
          searchFields: ['classification'],
        },
        {
          from: 'payment_installments',
          localField: '_id',
          foreignField: 'planId',
          as: 'installments',
          searchFields: [],
        },
      ],
    });

    const strategies = {
      search: () => this.plan.aggregateAndCount(joinPipeline, { aggregate: { skip, limit } }),
      normal: () =>
        this.plan.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [{ path: 'installments' }, { path: 'customer' }, { path: 'merchant' }, { path: 'case' }],
          sort: { createdAt: -1 },
        }),
    };

    const data = search ? await strategies.search() : await strategies.normal();

    return { data, message: 'payments plan successfully fetched' };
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
      { $set: { recovery_mode: 'PAYMENT_PLAN', payment_plan_id: plan._id, is_paused: true } },
    );

    return { data: plan, message: `Payment plan created successfully` };
  }

  async reconcilePayment(paymentId: string, user: User, payload: ReconcilePaymentDto): Promise<ServiceResponse<null>> {
    const payment = await this.payment.findById(paymentId);
    if (!payment) throw new NotFoundException('Payment not found');

    if (![PaymentStatus.FLAGGED, PaymentStatus.PARTIAL].includes(payment.status))
      throw new BadRequestException('Only flagged or partially paid payments can be reconciled');

    const callCase = await this.cases.findById(payment.caseId);
    if (!callCase) throw new NotFoundException('Case not found');

    switch (payload.status) {
      case 'confirmed':
      case 'partially_confirmed':
        await this.confirmReportedPayment(payment, callCase, payload, user);
        break;

      case 'rejected':
        await this.rejectReportedPayment(payment, callCase, payload, user);
        break;

      default:
        throw new BadRequestException('Invalid reconciliation status');
    }

    return { data: null, message: `Payment reconcillation done successfully` };
  }

  async updatePlanStatus(
    planId: string,
    user: User,
    payload: UpdatePaymentPlanStatusDto,
  ): Promise<ServiceResponse<any>> {
    const { status, reason } = payload;

    const plan = await this.plan.findById(planId);
    if (!plan) throw new NotFoundException('Payment plan not found.');

    const callCase = await this.cases.findById(plan.caseId);
    if (!callCase) throw new NotFoundException('Recovery case not found.');

    switch (status) {
      case PlanStatus.APPROVED:
        await this.approvePlan(plan, user._id);
        break;

      case PlanStatus.ACCEPT:
        await this.acceptPaymentPlan(plan, callCase);
        break;

      case PlanStatus.REJECTED:
        await this.rejectPaymentPlan(plan, callCase, reason);
        break;

      default:
        throw new BadRequestException(`Updating a payment plan to ${String(status)} is not allowed.`);
    }

    this.logger.log('The plan was updated');

    return {
      data: plan,
      message: `Payment plan successfully ${String(status).replace(/_/g, ' ')}.`,
    };
  }

  /**
   * UTILITY METHOD
   */
  async createPaymentLink(existingCase: Case, amount: number) {
    const { caseId } = existingCase;

    const theCase = await this.cases.findById(caseId);

    console.log(amount);
    console.log(theCase);

    return { paymentUrl: null, reference: null };
  }

  /**
   * PRIVATE METHODS
   */

  private async approvePlan(plan: PaymentPlan, approvedBy: ObjectId): Promise<void> {
    if (plan.status !== PaymentPlanStatus.PENDING)
      throw new BadRequestException('Only pending payment plans can be approved.');

    const now = new Date();

    const updated = await this.plan.findOneAndUpdate(
      { _id: plan._id, status: PaymentPlanStatus.PENDING },
      { $set: { status: PaymentPlanStatus.AWAITING_ACCEPTANCE, approvedAt: now, approvedBy } },
    );

    if (!updated) throw new BadRequestException('Payment plan has already been processed.');
  }

  private async acceptPaymentPlan(plan: PaymentPlan, callCase: Case): Promise<void> {
    if (plan.status !== PaymentPlanStatus.AWAITING_ACCEPTANCE)
      throw new BadRequestException('This payment plan is not awaiting debtor acceptance.');

    const now = new Date();

    const updated = await this.plan.findOneAndUpdate(
      { _id: plan._id, status: PaymentPlanStatus.AWAITING_ACCEPTANCE },
      { $set: { status: PaymentPlanStatus.ACTIVE, acceptedAt: now } },
    );

    if (!updated) throw new BadRequestException('Payment plan has already been processed.');

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          recoveryState: RecoveryState.PLAN_ACTIVE,
          recoveryStateUpdatedAt: now,
          hold: true,
          paused: false,
          pauseReason: null,
          nextAction: 'Monitor active payment plan',
          nextActionAt: plan.firstDueDate,
        },
      },
    );
  }

  private async rejectPaymentPlan(plan: PaymentPlan, callCase: Case, reason?: string): Promise<void> {
    if (![PaymentPlanStatus.PENDING, PaymentPlanStatus.AWAITING_ACCEPTANCE].includes(plan.status)) {
      throw new BadRequestException('This payment plan can no longer be rejected.');
    }

    if (!reason?.trim()) throw new BadRequestException('A rejection reason is required.');

    const now = new Date();

    const updated = await this.plan.findOneAndUpdate(
      {
        _id: plan._id,
        status: { $in: [PaymentPlanStatus.PENDING, PaymentPlanStatus.AWAITING_ACCEPTANCE] },
      },
      {
        $set: {
          status: PaymentPlanStatus.DECLINED,
          declinedAt: now,
          declineReason: reason,
        },
      },
    );

    if (!updated) throw new BadRequestException('Payment plan has already been processed.');

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          recoveryState: RecoveryState.REVIEW,
          recoveryStateUpdatedAt: now,
          hold: false,
          paused: false,
          pauseReason: null,
          nextAction: 'Review declined payment plan',
          nextActionAt: now,
        },
      },
    );
  }

  private async confirmReportedPayment(
    payment: Payment,
    callCase: Case,
    payload: ReconcilePaymentDto,
    user: User,
  ): Promise<void> {
    const verifiedAmount = payload.verifiedAmount;

    if (!verifiedAmount || verifiedAmount <= 0)
      throw new BadRequestException('Verified payment amount must be greater than zero');
    if (verifiedAmount > callCase.outstandingBalance) {
      throw new BadRequestException('Verified amount cannot exceed the outstanding balance');
    }

    const isFullyPaid = verifiedAmount >= callCase.outstandingBalance;

    if (payload.status === 'confirmed' && !isFullyPaid) {
      throw new BadRequestException(
        'The verified amount does not cover the outstanding balance. Use partially_confirmed.',
      );
    }

    if (payload.status === 'partially_confirmed' && isFullyPaid) {
      throw new BadRequestException('The verified amount covers the outstanding balance. Use confirmed.');
    }

    const now = new Date();
    const remainingBalance = callCase.outstandingBalance - verifiedAmount;

    await this.payment.findOneAndUpdate(
      { _id: payment._id, status: { $in: [PaymentStatus.FLAGGED, PaymentStatus.PARTIAL] } },
      {
        $set: {
          amountPaid: verifiedAmount,
          status: isFullyPaid ? PaymentStatus.PAID : PaymentStatus.PARTIAL,
          confirmedAt: now,
          paidAt: now,
          verifiedAt: now,
          verifiedBy: user._id,
        },
      },
    );

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $inc: { amountPaid: verifiedAmount },
        $set: {
          outstandingBalance: remainingBalance,
          hold: false,
          paused: false,
          pauseReason: null,
          recoveryState: isFullyPaid ? 'RESOLVED' : callCase.prevRecoveryState || 'REVIEW',
          recoveryStateUpdatedAt: now,
          nextAction: isFullyPaid ? 'Payment verified - case resolved' : 'Continue recovery for outstanding balance',
          nextActionAt: now,
          lastOutcomeAt: now,
        },
      },
    );
  }

  private async rejectReportedPayment(
    payment: Payment,
    callCase: Case,
    payload: ReconcilePaymentDto,
    user: User,
  ): Promise<void> {
    if (!payload.reason?.trim()) {
      throw new BadRequestException('A reason is required when rejecting a reported payment');
    }

    const now = new Date();

    await this.payment.findOneAndUpdate(
      { _id: payment._id, status: { $in: [PaymentStatus.FLAGGED, PaymentStatus.PARTIAL] } },
      {
        $set: {
          status: PaymentStatus.CANCELLED,
          amountPaid: 0,
          rejectionReason: payload.reason,
          verifiedAt: now,
          verifiedBy: user._id,
        },
      },
    );

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          hold: false,
          paused: false,
          pauseReason: null,
          recoveryState: callCase.prevRecoveryState || 'REVIEW',
          recoveryStateUpdatedAt: now,
          nextAction: 'Resume recovery - reported payment rejected',
          nextActionAt: now,
        },
      },
    );
  }
}
