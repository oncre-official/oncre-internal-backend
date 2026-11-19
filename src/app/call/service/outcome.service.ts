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

import { CallOutcomeRepository } from '../repository/call-outcome.repository copy';
import { CallDisposition, CallScheduleStatus, ConversationOutcome, IHandleOutcome } from '../types/index.interface';

const LOCK_MINUTES = 15;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

type OutcomeHandler = (call: Call, callCase: Case, data: Record<string, any>) => Promise<void>;
@Injectable()
export class OutcomeService {
  private readonly logger = new Logger(OutcomeService.name);

  constructor(
    private readonly call: CallRepository,
    private readonly task: TaskRepository,
    private readonly cases: CaseRepository,
    private readonly message: MessageRepository,
    private readonly outcome: CallOutcomeRepository,
  ) {}

  async handleOutcome(payload: IHandleOutcome): Promise<void> {
    const { call, log, disposition, outcome, payload: data, case: callCase } = payload;

    switch (disposition) {
      case CallDisposition.WRONG_NUMBER:
        await this.pauseEngine(call, 'Invalid Number');
        return;

      case CallDisposition.NO_ANSWER:
        await this.reschedule(callCase, call.day);
        return;

      case CallDisposition.SWITCHED_OFF:
        await this.handleSwitchedOff(call, callCase, payload);
        return;

      case CallDisposition.ANSWERED:
        break;

      default:
        throw new BadRequestException(`Unsupported call disposition: ${String(disposition)}`);
    }

    if (!callCase) throw new NotFoundException(`Case not found for call ${String(call?._id)}`);

    await this.outcome.create({
      callId: call._id,
      callLogId: log._id,
      caseId: call.caseId,
      merchantId: call.merchantId,
      customerId: call.customerId,
      agentId: log.agentId,
      outcome,
      data,
      processed: true,
      processedAt: new Date(),
    });

    const handler = this.outcomeHandlers[outcome];
    if (!handler) throw new Error(`No handler for outcome: ${outcome}`);

    await handler(call, callCase, data ?? {});

    this.logger.log('Outcome handled successfully');
  }

  /**
   * PUBLIC  UTILITY METHOD
   */

  public async createCallSchedule(recoveryCase: any, day: number, baseDate: Date): Promise<void> {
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

  private readonly outcomeHandlers: Record<ConversationOutcome, OutcomeHandler> = {
    [ConversationOutcome.PROMISE_TO_PAY]: async (call, callCase, data) => {
      await this.handlePromiseToPay(call, callCase, data);
    },

    [ConversationOutcome.PART_PAYMENT_AGREED]: async (call, callCase, data) => {
      await this.handlePaymentPlan(call, callCase, data);
    },

    [ConversationOutcome.ALREADY_PAID]: async (call, callCase, data) => {
      await this.handleAlreadyPaid(call, callCase, data);
    },

    [ConversationOutcome.CALL_BACK_LATER]: async (call, callCase, data) => {
      await this.handleCallBackLater(call, callCase, data);
    },

    [ConversationOutcome.REFUSED_TO_PAY]: async (call, callCase, data) => {
      await this.handleRefusedToPay(call, callCase, data);
    },

    [ConversationOutcome.DEBTOR_DISPUTES]: async (call, callCase, data) => {
      await this.handleDebtorDisputes(call, callCase, data);
    },

    [ConversationOutcome.ENGAGED_NO_AGREEMENT]: async (call, callCase, data) => {
      await this.handleDebtorDisputes(call, callCase, data);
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

  private async pauseEngine(call: Call, reason: string) {
    if (!call.case) await call.populate('case');
    if (!call.case) throw new NotFoundException(`Case not found for call ${String(call._id)}`);

    await call.case.updateOne({
      is_paused: true,
      pause_reason: reason,
    });
  }

  private async handleSwitchedOff(call: Call, callCase: Case, payload: Record<string, any>): Promise<void> {
    await this.cases.findById(call.caseId);

    this.logger.log(`Phone switched off for case ${callCase.caseId}`);

    console.log(payload);

    // This is different from NO_ANSWER.
    // The flow calls for a neutral callback SMS without debt details.
    // Add that message action when implementing the messaging rules.
  }

  private async handlePromiseToPay(call: Call, callCase: Case, payload: Record<string, any>): Promise<void> {
    this.logger.log(`Promise to pay recorded for case ${callCase.caseId}`);

    await this.cases.findById(call.caseId);

    console.log(payload);

    // data contains:
    // promisedDate
    // promisedAmount
    // paymentType
    // paymentRoute (optional)

    // Next: create the promise record and set the case recovery state
    // to PROMISE_PENDING.
  }

  private async handlePaymentPlan(call: Call, callCase: Case, payload: Record<string, any>): Promise<void> {
    this.logger.log(`Payment plan recorded for case ${callCase.caseId}`);

    await this.cases.findById(call.caseId);

    console.log(payload);

    // data contains:
    // numberOfInstalments
    // amountPerInstalment
    // frequency
    // firstDueDate

    // Next: create the pending payment plan.
    // The plan must remain pending until institution approval
    // and debtor acceptance.
  }

  private async handleAlreadyPaid(call: Call, callCase: Case, payload: Record<string, any>): Promise<void> {
    this.logger.log(`Already paid reported for case ${callCase.caseId}`);

    await this.cases.findById(call.caseId);

    console.log(payload);

    // data contains:
    // paymentDate
    // amount
    // channel
    // reference (optional)
    // proofAvailable
    // proofSubmissionMethod (when applicable)

    // Next: open reconciliation and request/record payment proof.
  }

  private async handleCallBackLater(call: Call, callCase: Case, payload: Record<string, any>): Promise<void> {
    this.logger.log(`Callback requested for case ${callCase.caseId}`);

    await this.cases.findById(call.caseId);

    console.log(payload);

    // data contains:
    // callbackDate
    // timeWindow
    // specificTime (when applicable)
    // preferredNumber (optional)

    // Next: create a callback task and suppress automated calls
    // until the callback window has passed.
  }

  private async handleRefusedToPay(call: Call, callCase: Case, payload: Record<string, any>): Promise<void> {
    this.logger.log(`Refusal to pay recorded for case ${callCase.caseId}`);

    await this.cases.findById(call.caseId);

    console.log(payload);

    // data contains:
    // reason
    // isDispute

    // If the reason is a dispute, the request should have been routed
    // to DEBTOR_DISPUTES before it gets here.
    // If the debtor can afford a smaller amount, it should have been
    // routed to PART_PAYMENT_AGREED.
    // This handler is for a genuine refusal to pay.
  }

  private async handleDebtorDisputes(call: Call, callCase: Case, payload: Record<string, any>): Promise<void> {
    this.logger.log(`Debt dispute recorded for case ${callCase.caseId}`);

    await this.cases.findById(call.caseId);

    console.log(payload);

    // data contains:
    // disputedPart
    // disputedAmount (when applicable)
    // reason
    // supportingDocuments
    // proofSubmissionMethod (when applicable)
    // statement

    // Next: open the dispute and pause recovery pending review.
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
