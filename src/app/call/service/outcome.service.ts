import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';

import { Call } from '@on/app/call/model/call.model';
import { CallRepository } from '@on/app/call/repository/call.repository';
import { IRecoveryEngineConfig, RECOVERY_ENGINES } from '@on/app/case/helper/const';
import { Case } from '@on/app/case/model/case.model';
import { CaseRepository } from '@on/app/case/repository/case.repository';
import { CaseStatus, RecoveryClassification, RecoveryScheduleStatus } from '@on/app/case/types/index.interface';
import { MerchantType } from '@on/app/merchant/types/index.interface';
import { MessageRepository } from '@on/app/message/repository/message.repository';
import { MessageScheduleStatus, MessageType } from '@on/app/message/types/index.interface';
import { TaskRepository } from '@on/app/task/repository/task.repository';
import { StaffTaskStatus } from '@on/app/task/types/index.interface';

import { CallOutcome, CallScheduleStatus, IHandleOutcome } from '../types/index.interface';

const LOCK_MINUTES = 15;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

type OutcomeHandler = (call: Call, callCase?: Case) => Promise<void>;

@Injectable()
export class OutcomeService {
  private readonly logger = new Logger(OutcomeService.name);

  constructor(
    private readonly call: CallRepository,
    private readonly task: TaskRepository,
    private readonly cases: CaseRepository,
    private readonly message: MessageRepository,
  ) {}

  async handleOutcome(payload: IHandleOutcome): Promise<void> {
    const { call, outcome, case: callCase } = payload;

    const handler = this.outcomeHandlers[outcome];
    if (!handler) throw new Error(`No handler for outcome: ${outcome}`);

    await handler(call, callCase);

    this.logger.log('Outcome handled successfully');
  }

  /**
   * PUBLIC  UTILITY METHOD
   */

  public async createCallSchedule(recoveryCase: any, day: number, baseDate: Date): Promise<void> {
    console.log('I am here');

    const scheduledFor = this.getScheduledDate(baseDate, day);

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
   * PRIVATE METHODS
   */

  private readonly outcomeHandlers: Record<CallOutcome, OutcomeHandler> = {
    [CallOutcome.NO_ANSWER]: async (call, callCase) => {
      if (!callCase) throw new NotFoundException(`Case not found for call ${String(call?._id)}`);

      await this.reschedule(callCase, call.day);
    },

    [CallOutcome.PROMISE_TO_PAY]: async (call) => {
      await this.holdEscalation(call, 48);
    },

    [CallOutcome.PART_PAYMENT_AGREED]: async (call) => {
      await this.handlePaymentPlan(call);
    },

    [CallOutcome.WRONG_NUMBER]: async (call) => {
      await this.pauseEngine(call, 'Invalid Number');
    },
  };

  /**
   * PRIVATE UTILITY METHOD
   */

  private async reschedule(callCase: Case, currentDay: number): Promise<void> {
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

  private async holdEscalation(call: Call, hours: number) {
    console.log(hours);
    await this.cases.findById(call.caseId);
  }

  private async handlePaymentPlan(call: Call) {
    await this.cases.findById(call.caseId);
  }

  private async pauseEngine(call: Call, reason: string) {
    if (!call.case) await call.populate('case');
    if (!call.case) throw new NotFoundException(`Case not found for call ${String(call._id)}`);

    await call.case.updateOne({
      is_paused: true,
      pause_reason: reason,
    });
  }

  /**
   * PRIVATE HELPER METHOD
   */

  private getNextDay(days: number[], currentDay: number): number | null {
    const nextDay = [...new Set(days)].filter((day) => day > currentDay).sort((a, b) => a - b)[0];

    return nextDay ?? null;
  }

  private isCaseInactive(callCase: any): boolean {
    return callCase.paused === true || callCase.hold === true || callCase.status === CaseStatus.PAID_IN_FULL_CLOSED;
  }

  private getScheduledDate(baseDate: Date, day: number): Date {
    if (day <= 1) return new Date(baseDate);

    const scheduledFor = new Date(baseDate.getTime() + 60 * 60 * 1000);

    scheduledFor.setUTCDate(scheduledFor.getUTCDate() + day - 1);
    scheduledFor.setUTCHours(7, 0, 0, 0);

    return scheduledFor;
  }
}
