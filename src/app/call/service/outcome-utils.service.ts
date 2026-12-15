import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import { IRecoveryEngineConfig, RECOVERY_ENGINES } from '@on/app/case/helper/const';
import { Case } from '@on/app/case/model/case.model';
import { CaseRepository } from '@on/app/case/repository/case.repository';
import {
  CaseStatus,
  RecoveryClassification,
  RecoveryScheduleStatus,
  RecoveryState,
} from '@on/app/case/types/index.interface';
import { MerchantType } from '@on/app/merchant/types/index.interface';
import { MessageRepository } from '@on/app/message/repository/message.repository';
import { MessageScheduleStatus, MessageType } from '@on/app/message/types/index.interface';
import { PaymentFrequency } from '@on/app/payment/types/index.interface';
import { TaskRepository } from '@on/app/task/repository/task.repository';
import { StaffTaskStatus } from '@on/app/task/types/index.interface';

import { CallLog } from '../model/call-log.model';
import { CallRepository } from '../repository/call.repository';
import { CallScheduleStatus, ConversationOutcome, ScheduledOutcomeMessage } from '../types/index.interface';

const LOCK_MINUTES = 15;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class OutcomeUtilsService {
  protected readonly logger = new Logger(OutcomeUtilsService.name);

  constructor(
    protected readonly call: CallRepository,
    protected readonly task: TaskRepository,
    protected readonly cases: CaseRepository,
    protected readonly message: MessageRepository,
  ) {}

  /**
   * PUBLIC METHODS
   */

  public async createCallSchedule(recoveryCase: any, day: number, baseDate: Date, useExactDate = false): Promise<void> {
    const scheduledFor = useExactDate ? new Date(baseDate) : this.getScheduledDate(baseDate, day);

    await this.call.findOneAndCreate(
      { caseId: recoveryCase._id, day },
      {
        caseId: recoveryCase._id,
        engine: recoveryCase.classification,
        merchantId: recoveryCase.merchantId,
        customerId: recoveryCase.customerId,
        day,
        scheduledAt: new Date(),
        scheduledFor,
        status: CallScheduleStatus.PENDING,
        attempts: 0,
        meta: { classification: recoveryCase.classification },
      },
    );
  }

  public async createMessageSchedule(
    recoveryCase: any,
    day: number,
    baseDate: Date,
    type = MessageType.RECOVERY,
  ): Promise<void> {
    const scheduledFor = this.getScheduledDate(baseDate, day);

    await this.message.findOneAndCreate(
      { caseId: recoveryCase._id, day, type },
      {
        caseId: recoveryCase._id,
        merchantId: recoveryCase.merchantId,
        customerId: recoveryCase.customerId,
        day,
        scheduledAt: new Date(),
        scheduledFor,
        type,
        status: MessageScheduleStatus.PENDING,
        attempts: 0,
        meta: {
          classification: recoveryCase.classification,
        },
      },
    );

    const theCase = await this.cases.findById(recoveryCase._id, { populate: [{ path: 'merchant' }] });

    if (day === 1 && theCase.merchant.type === MerchantType.STANDARD)
      await this.createMessageSchedule(recoveryCase, day, baseDate, MessageType.ACTIVATION);
  }

  public async createOutcomeMessageSchedule(payload: ScheduledOutcomeMessage): Promise<void> {
    const { callCase, log, templateId, dedupeKey, data } = payload;

    const now = new Date();
    const scheduledFor = this.getScheduledDate(now, 0);

    await this.message.findOneAndCreate(
      { caseId: callCase._id, type: MessageType.OUTCOME, 'meta.dedupeKey': dedupeKey },
      {
        caseId: callCase._id,
        merchantId: callCase.merchantId,
        customerId: callCase.customerId,
        day: 0,
        scheduledAt: now,
        scheduledFor,
        type: MessageType.OUTCOME,
        status: MessageScheduleStatus.PENDING,
        attempts: 0,
        meta: {
          classification: callCase.classification,
          templateId,
          templateData: data ?? {},
          dedupeKey,
          callLogId: log?._id,
        },
      },
    );
  }

  public async createTaskSchedule(
    recoveryCase: any,
    task: IRecoveryEngineConfig['tasks'][number],
    baseDate: Date,
  ): Promise<void> {
    const scheduledFor = this.getScheduledDate(baseDate, task.day);

    await this.task.findOneAndCreate(
      { caseId: recoveryCase._id, day: task.day },
      {
        caseId: recoveryCase._id,
        merchantId: recoveryCase.merchantId,
        customerId: recoveryCase.customerId,
        assignedTo: recoveryCase.agentId ?? undefined,
        supervisorId: recoveryCase.supervisorId ?? undefined,
        title: task.title,
        description: task.description,
        priority: task.priority,
        day: task.day,
        scheduledAt: new Date(),
        scheduledFor,
        status: StaffTaskStatus.PENDING,
        attempts: 0,
        meta: {
          classification: recoveryCase.classification,
          caseReference: recoveryCase.caseId,
          activityType: 'RECOVERY_FOLLOW_UP',
        },
      },
    );
  }

  public getRecoveryConfig(classification: RecoveryClassification): IRecoveryEngineConfig | null {
    return RECOVERY_ENGINES[classification] ?? null;
  }

  /**
   * PROTECTED UTILITY METHODS
   */

  protected async reschedule(callCase: Case, currentDay: number): Promise<void> {
    if (this.isCaseInactive(callCase)) return;

    const config = this.getRecoveryConfig(callCase.classification);
    if (!config) throw new BadRequestException('Recovery configuration not found');

    const now = new Date();
    const lockUntil = new Date(now.getTime() + LOCK_MINUTES * 60 * 1000);

    const claimedCase: any = await this.cases.findOneAndUpdate(
      {
        _id: callCase._id,
        status: { $nin: [CaseStatus.PAID_IN_FULL_CLOSED] },
        paused: { $ne: true },
        hold: { $ne: true },
        $or: [
          { 'schedule.lockUntil': { $exists: false } },
          { 'schedule.lockUntil': null },
          { 'schedule.lockUntil': { $lte: now } },
        ],
      },
      {
        $set: {
          'schedule.lockedAt': now,
          'schedule.lockUntil': lockUntil,
          'schedule.status': RecoveryScheduleStatus.PROCESSING,
        },
        $inc: { 'schedule.attempts': 1 },
      },
    );

    if (!claimedCase) {
      this.logger.warn(`Progression skipped; case ${callCase.caseId} is locked`);
      return;
    }

    try {
      const baseDate = claimedCase.activatedAt ?? claimedCase.createdAt ?? new Date(Date.now() - SEVEN_DAYS_MS);

      const nextCallDay = this.getNextDay(config.calls ?? [], currentDay);
      const nextMessageDay = this.getNextDay(config.messages ?? [], currentDay);

      const nextTask = (config.tasks ?? []).filter((item) => item.day > currentDay).sort((a, b) => a.day - b.day)[0];

      if (nextCallDay !== null) await this.createCallSchedule(claimedCase, nextCallDay, baseDate);
      if (nextMessageDay !== null) await this.createMessageSchedule(claimedCase, nextMessageDay, baseDate);
      if (nextTask) await this.createTaskSchedule(claimedCase, nextTask, baseDate);

      const [callTotal, messageTotal, taskTotal] = await Promise.all([
        this.call.count({ caseId: claimedCase._id }),
        this.message.count({ caseId: claimedCase._id }),
        this.task.count({ caseId: claimedCase._id }),
      ]);

      const updated = await this.cases.findOneAndUpdate(
        { _id: claimedCase._id, 'schedule.lockUntil': lockUntil },
        {
          $set: {
            'schedule.call.total': callTotal,
            'schedule.messaging.total': messageTotal,
            'schedule.task.total': taskTotal,
            'schedule.lastAttemptAt': new Date(),
            'schedule.status': RecoveryScheduleStatus.PARTIALLY_SCHEDULED,
          },
          $unset: {
            'schedule.lockedAt': 1,
            'schedule.lockUntil': 1,
            'schedule.lastError': 1,
          },
        },
      );

      if (!updated) throw new BadRequestException('Could not finalize recovery progression');

      this.logger.log(
        `Progressed ${claimedCase.caseId} after Day ${currentDay}. ` +
          `Next call: ${nextCallDay ?? 'none'}, ` +
          `next message: ${nextMessageDay ?? 'none'}, ` +
          `next task: ${nextTask?.day ?? 'none'}`,
      );
    } catch (error: any) {
      await this.cases.findOneAndUpdate(
        { _id: claimedCase._id, 'schedule.lockUntil': lockUntil },
        {
          $set: {
            'schedule.status': RecoveryScheduleStatus.FAILED,
            'schedule.lastError': error.message,
            'schedule.lastAttemptAt': new Date(),
          },
          $unset: {
            'schedule.lockedAt': 1,
            'schedule.lockUntil': 1,
          },
        },
      );

      throw error;
    }
  }

  protected async updateRecoveryState(callCase: Case, state: string): Promise<void> {
    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          prevRecoveryState: callCase.recoveryState,
          recoveryState: state as RecoveryState,
          recoveryStateUpdatedAt: new Date(),
        },
      },
    );
  }

  protected async createTask(payload: {
    callCase: Case;
    title: string;
    description: string;
    scheduledFor: Date;
    priority: string;
    activityType: string;
    meta?: Record<string, any>;
  }): Promise<void> {
    const { callCase, title, description, scheduledFor, priority, activityType, meta } = payload;

    await this.task.findOneAndCreate(
      {
        caseId: callCase._id,
        title,
        'meta.activityType': activityType,
      },
      {
        caseId: callCase._id,
        merchantId: callCase.merchantId,
        customerId: callCase.customerId,
        assignedTo: callCase.agentId,
        supervisorId: callCase.supervisorId,
        title,
        description,
        day: 0,
        scheduledAt: new Date(),
        scheduledFor,
        status: StaffTaskStatus.PENDING,
        attempts: 0,
        priority,
        meta: {
          classification: callCase.classification,
          caseReference: callCase.caseId,
          activityType,
          ...meta,
        },
      },
    );
  }

  protected async createCallbackTask(
    callCase: Case,
    callbackDate: Date,
    preferredNumber?: string,
    description = 'Call the debtor back.',
    meta?: Record<string, any>,
  ): Promise<void> {
    await this.createTask({
      callCase,
      title: 'Debtor callback',
      description: `${description}${preferredNumber ? ` Preferred number: ${preferredNumber}` : ''}`,
      scheduledFor: callbackDate,
      priority: 'high',
      activityType: 'DEBTOR_CALLBACK',
      meta: {
        callbackDate,
        preferredNumber,
        ...meta,
      },
    });
  }

  protected async updateCaseContactDetails(callCase: Case, log: CallLog): Promise<void> {
    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      { $set: { lastContactAt: log.attemptedAt ?? new Date() } },
    );
  }

  /**
   * PROTECTED HELPER METHODS
   */

  protected getNextDay(days: number[], currentDay: number): number | null {
    const nextDay = [...new Set(days)].filter((day) => day > currentDay).sort((a, b) => a - b)[0];

    return nextDay ?? null;
  }

  protected isCaseInactive(callCase: any): boolean {
    return callCase.paused === true || callCase.hold === true || callCase.status === CaseStatus.PAID_IN_FULL_CLOSED;
  }

  protected getScheduledDate(baseDate: Date, day: number): Date {
    if (day <= 1) return new Date(baseDate);

    const scheduledFor = new Date(baseDate.getTime() + 60 * 60 * 1000);

    scheduledFor.setUTCDate(scheduledFor.getUTCDate() + day - 1);
    scheduledFor.setUTCHours(7, 0, 0, 0);

    return scheduledFor;
  }

  protected addDays(date: Date, days: number): Date {
    const result = new Date(date);
    result.setDate(result.getDate() + days);

    return result;
  }

  protected validateOutcome(outcome: ConversationOutcome, data: any): void {
    switch (outcome) {
      case ConversationOutcome.PROMISE_TO_PAY:
        if (!data.promisedDate || data.promisedAmount <= 0 || !['single', 'instalments'].includes(data.paymentType)) {
          throw new BadRequestException('Invalid promise-to-pay details.');
        }
        break;

      case ConversationOutcome.PART_PAYMENT_AGREED: {
        const { numberOfInstalments, amountPerInstalment, totalAmount, firstDueDate } = data;

        if (numberOfInstalments <= 0 || amountPerInstalment <= 0 || totalAmount <= 0 || !firstDueDate) {
          throw new BadRequestException('Invalid payment plan details.');
        }
        break;
      }
      case ConversationOutcome.ALREADY_PAID:
        if (!data.paymentDate || data.amount <= 0 || !data.channel) {
          throw new BadRequestException('Invalid reported payment details.');
        }
        break;

      case ConversationOutcome.CALL_BACK_LATER:
        if (!data.callbackDate || !data.timeWindow || !data.preferredNumber) {
          throw new BadRequestException('Invalid callback details.');
        }
        break;

      case ConversationOutcome.REFUSED_TO_PAY:
        if (!data.reason) throw new BadRequestException('A refusal reason is required.');

        break;

      case ConversationOutcome.DEBTOR_DISPUTES:
        if (data.disputedAmount === undefined || data.disputedAmount <= 0 || !data.reason) {
          throw new BadRequestException('Invalid dispute details.');
        }
        break;

      case ConversationOutcome.ENGAGED_NO_AGREEMENT:
        break;

      default:
        throw new BadRequestException('Unsupported conversation outcome.');
    }
  }

  protected recoveryState(outcome: ConversationOutcome, data: any): RecoveryState {
    switch (outcome) {
      case ConversationOutcome.PROMISE_TO_PAY:
        return RecoveryState.PROMISE_PENDING;

      case ConversationOutcome.PART_PAYMENT_AGREED:
        return RecoveryState.PLAN_PENDING;

      case ConversationOutcome.ALREADY_PAID:
        return RecoveryState.RECONCILIATION_OPEN;

      case ConversationOutcome.CALL_BACK_LATER:
        return RecoveryState.CALLBACK_OPEN;

      case ConversationOutcome.REFUSED_TO_PAY:
        return data.isDispute ? RecoveryState.DISPUTE_OPEN : RecoveryState.NO_AGREEMENT;

      case ConversationOutcome.DEBTOR_DISPUTES:
        return RecoveryState.DISPUTE_OPEN;

      case ConversationOutcome.ENGAGED_NO_AGREEMENT:
        return RecoveryState.ENGAGED_NO_AGREEMENT;

      default:
        throw new BadRequestException('Unsupported conversation outcome.');
    }
  }

  protected mapPaymentFrequency(value: string): PaymentFrequency {
    const normalized = value.toLowerCase().replace(/[\s-]/g, '_');

    switch (normalized) {
      case 'weekly':
        return PaymentFrequency.WEEKLY;

      case 'fortnightly':
      case 'biweekly':
      case 'bi_weekly':
        return PaymentFrequency.BI_WEEKLY;

      case 'monthly':
        return PaymentFrequency.MONTHLY;

      case 'custom':
        return PaymentFrequency.CUSTOM;

      default:
        throw new BadRequestException(`Unsupported payment frequency: ${value}`);
    }
  }

  protected getInstallmentDate(firstDueDate: Date, index: number, frequency: PaymentFrequency): Date {
    const date = new Date(firstDueDate);

    switch (frequency) {
      case PaymentFrequency.WEEKLY:
        date.setDate(date.getDate() + index * 7);
        break;

      case PaymentFrequency.BI_WEEKLY:
        date.setDate(date.getDate() + index * 14);
        break;

      case PaymentFrequency.MONTHLY: {
        const originalDay = date.getDate();
        const targetMonth = date.getMonth() + index;

        date.setDate(1);
        date.setMonth(targetMonth);

        const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();

        date.setDate(Math.min(originalDay, lastDay));
        break;
      }

      case PaymentFrequency.CUSTOM:
        throw new BadRequestException('Custom instalment dates must be supplied individually.');

      default:
        throw new BadRequestException('Unsupported payment frequency.');
    }

    return date;
  }
}
