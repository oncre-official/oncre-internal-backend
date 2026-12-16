import { randomBytes } from 'crypto';

import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';

import { Call } from '@on/app/call/model/call.model';
import { CallRepository } from '@on/app/call/repository/call.repository';
import { WRONG_NUMBER_PAUSE_REASON } from '@on/app/case/helper/const';
import { Case } from '@on/app/case/model/case.model';
import { CaseRepository } from '@on/app/case/repository/case.repository';
import { DisputeRepository } from '@on/app/case/repository/dispute.repository';
import { DisputeStatus } from '@on/app/case/types/dispute.interface';
import { CallOutcome } from '@on/app/case/types/index.interface';
import { MessageRepository } from '@on/app/message/repository/message.repository';
import { MessageType } from '@on/app/message/types/index.interface';
import { PaymentInstallmentRepository } from '@on/app/payment/repository/payment-installment.repository';
import { PaymentPlanRepository } from '@on/app/payment/repository/payment-plan.repository';
import { PaymentRepository } from '@on/app/payment/repository/payment.repository';
import {
  InstallmentPaymentStatus,
  PaymentFrequency,
  PaymentGenerationStatus,
  PaymentPlanStatus,
  PaymentStatus,
} from '@on/app/payment/types/index.interface';
import { TaskRepository } from '@on/app/task/repository/task.repository';
import { formatDateNG } from '@on/helpers/date';

import { CallLog } from '../model/call-log.model';
import { CallOutcomeDocument } from '../model/call-outcome.model';
import { CallOutcomeRepository } from '../repository/call-outcome.repository copy';
import {
  CallDisposition,
  ConversationOutcome,
  IHandleOutcome,
  ScheduledOutcomeMessage,
} from '../types/index.interface';
import {
  IAlreadyPaid,
  ICallBackLater,
  IDebtorDisputes,
  IPartPaymentAgreed,
  IPromiseToPay,
  IRefusedToPay,
} from '../types/outcome.interface';

import { OutcomeUtilsService } from './outcome-utils.service';

type OutcomeHandler = (
  call: Call,
  callCase: Case,
  log: CallLog,
  data: Record<string, any> | any,
  outcome?: CallOutcomeDocument,
) => Promise<void>;

@Injectable()
export class OutcomeService extends OutcomeUtilsService {
  readonly logger = new Logger(OutcomeService.name);

  constructor(
    call: CallRepository,
    task: TaskRepository,
    cases: CaseRepository,
    message: MessageRepository,
    private readonly dispute: DisputeRepository,
    private readonly payment: PaymentRepository,
    private readonly plan: PaymentPlanRepository,
    private readonly outcome: CallOutcomeRepository,
    private readonly installment: PaymentInstallmentRepository,
  ) {
    super(call, task, cases, message);
  }

  async handleOutcome(payload: IHandleOutcome): Promise<void> {
    const { call, log, disposition, outcome, payload: data, case: callCase } = payload;

    if (!callCase) throw new NotFoundException(`Case not found for call ${String(call._id)}`);
    if (!log) throw new BadRequestException('Call log is required.');

    await this.updateCaseContactDetails(callCase, log);
    await this.handleDisposition(call, callCase, log, disposition);

    if (disposition !== CallDisposition.ANSWERED) return;

    const conversationOutcome = outcome ?? ConversationOutcome.ENGAGED_NO_AGREEMENT;
    const outcomeData = data ?? { reason: log.reasonNothingAgreed ?? '' };
    if (conversationOutcome !== ConversationOutcome.ENGAGED_NO_AGREEMENT && !data)
      throw new BadRequestException('Outcome details are required.');

    this.validateOutcome(conversationOutcome, outcomeData);

    const record = await this.outcome.create({
      callId: call._id,
      callLogId: log._id,
      caseId: call.caseId,
      merchantId: call.merchantId,
      customerId: call.customerId,
      agentId: log.agentId,
      outcome,
      data: outcomeData,
      processed: false,
    });

    if (conversationOutcome === ConversationOutcome.ENGAGED_NO_AGREEMENT)
      await this.handleNoAgreement(call, callCase, log);
    else {
      const handler = this.outcomeHandlers[conversationOutcome];
      if (!handler) throw new BadRequestException(`Unsupported conversation outcome: ${conversationOutcome}`);

      await handler(call, callCase, log, outcomeData ?? {}, record ?? {});
    }

    const recoveryState = this.recoveryState(conversationOutcome, outcomeData);

    await this.outcome.findOneAndUpdate(
      { _id: record._id },
      { $set: { recoveryState, processed: true, processedAt: new Date() } },
    );

    this.logger.log(`Handled ${conversationOutcome} for case ${callCase.caseId}`);
  }

  /**
   * PRIVATE METHODS
   */

  private readonly outcomeHandlers: Record<ConversationOutcome, OutcomeHandler> = {
    [ConversationOutcome.PROMISE_TO_PAY]: async (call, callCase, log, data) => {
      await this.handlePromiseToPay(call, callCase, log, data);
    },

    [ConversationOutcome.PART_PAYMENT_AGREED]: async (call, callCase, log, data, outcome) => {
      await this.handlePartPaymentAgreed(call, callCase, log, data, outcome);
    },

    [ConversationOutcome.ALREADY_PAID]: async (call, callCase, log, data, outcome) => {
      await this.handleAlreadyPaid(call, callCase, log, data, outcome);
    },

    [ConversationOutcome.CALL_BACK_LATER]: async (call, callCase, log, data) => {
      await this.handleCallBackLater(call, callCase, log, data);
    },

    [ConversationOutcome.REFUSED_TO_PAY]: async (call, callCase, log, data, outcome) => {
      await this.handleRefusedToPay(call, callCase, log, data, outcome);
    },

    [ConversationOutcome.DEBTOR_DISPUTES]: async (call, callCase, log, data, outcome) => {
      await this.handleDebtorDisputes(call, callCase, log, data, outcome);
    },

    [ConversationOutcome.ENGAGED_NO_AGREEMENT]: async (call, callCase, log) => {
      await this.handleNoAgreement(call, callCase, log);
    },
  };

  /**
   * DISPOSITION HANDLING
   */

  private async handleDisposition(
    call: Call,
    callCase: Case,
    log: CallLog,
    disposition: CallDisposition,
  ): Promise<void> {
    switch (disposition) {
      case CallDisposition.ANSWERED:
        await this.handleAnswered(callCase, log);
        break;

      case CallDisposition.NO_ANSWER:
        await this.handleNoAnswer(call, callCase, log);
        break;

      case CallDisposition.SWITCHED_OFF:
        await this.handleSwitchedOff(call, callCase, log);
        break;

      case CallDisposition.WRONG_NUMBER:
        await this.handleWrongNumber(call, callCase, log);
        break;

      default:
        throw new BadRequestException(`Unsupported call disposition: ${String(disposition)}`);
    }
  }

  private async handleAnswered(callCase: Case, log: CallLog): Promise<void> {
    const update: any = {
      lastContactAt: log.attemptedAt ?? new Date(),
    };

    if (log.identityConfirmed) {
      update.identityConfirmedAt = log.attemptedAt ?? new Date();
    }

    await this.cases.findOneAndUpdate({ _id: callCase._id }, { $set: update });
  }

  private async handleNoAnswer(call: Call, callCase: Case, log: CallLog): Promise<void> {
    if (this.isCaseInactive(callCase)) return;

    await this.updateRecoveryState(callCase, 'UNREACHABLE');

    const outcomeMessagePayload: ScheduledOutcomeMessage = {
      callCase,
      log,
      templateId: 'M02',
      dedupeKey: `M02:${String(log._id)}`,
    };

    await this.createOutcomeMessageSchedule(outcomeMessagePayload);

    await this.reschedule(callCase, call.day);
  }

  private async handleSwitchedOff(call: Call, callCase: Case, log: CallLog): Promise<void> {
    if (this.isCaseInactive(callCase)) return;

    await this.updateRecoveryState(callCase, 'CHANNEL_UNREACHABLE');

    const details = log.switchedOffDetails ?? {};

    if (details.betterTimeToCall) {
      await this.createCallbackTask(
        callCase,
        details.betterTimeToCall,
        details.alternateNumber,
        'Follow up because the debtor phone was switched off.',
      );
    }

    const outcomeMessagePayload: ScheduledOutcomeMessage = {
      callCase,
      log,
      templateId: 'M02',
      dedupeKey: `M02:${String(log._id)}`,
    };

    await this.createOutcomeMessageSchedule(outcomeMessagePayload);

    await this.reschedule(callCase, call.day);
  }

  private async handleWrongNumber(call: Call, callCase: Case, log: CallLog): Promise<void> {
    const details = log.wrongNumberDetails;

    if (!details) throw new BadRequestException('Wrong number details are required.');

    await this.updateRecoveryState(callCase, 'CONTACT_UNVERIFIED');

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          paused: true,
          pauseReason: WRONG_NUMBER_PAUSE_REASON,
          pausedAt: new Date(),
          lastOutcome: CallOutcome.WRONG_NUMBER,
          lastOutcomeAt: new Date(),
          'flags.contactUnverified': true,
          'flags.numberReviewRequired': true,
        },
      },
    );

    await this.createTask({
      callCase,
      title: 'Review incorrect debtor contact',
      description:
        'The agent reported that the phone number does not belong to the debtor. Verify the debtor contact details before further recovery activity.',
      scheduledFor: new Date(),
      priority: 'high',
      activityType: 'WRONG_NUMBER_REVIEW',
      meta: {
        respondent: details.respondent,
        knowsDebtor: details.knowsDebtor,
        offeredNumber: details.offeredNumber,
        callId: call._id,
        callLogId: log._id,
      },
    });

    this.logger.warn(`Wrong number reported for case ${callCase.caseId}. Automatic recovery paused.`);
  }

  /**
   *  HANDLE OUTCOME
   */

  private async handleNoAgreement(call: Call, callCase: Case, log: CallLog): Promise<void> {
    await this.updateRecoveryState(callCase, 'ENGAGED_NO_AGREEMENT');

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      { $set: { lastOutcome: 'ENGAGED_NO_AGREEMENT', lastOutcomeAt: new Date() } },
    );

    await this.createTask({
      callCase,
      title: 'Follow up on debtor with no agreement',
      description: log.reasonNothingAgreed || 'Debtor was reached but no payment agreement was reached.',
      scheduledFor: this.addDays(new Date(), 4),
      priority: 'medium',
      activityType: 'NO_AGREEMENT_FOLLOW_UP',
      meta: {
        callId: call._id,
        callLogId: log._id,
      },
    });

    const config = this.getRecoveryConfig(callCase.classification);
    const nextCallDay = this.getNextDay(config?.calls ?? [], call.day);

    if (nextCallDay !== null) await this.createCallSchedule(callCase, nextCallDay, new Date());

    await this.createTask({
      callCase,
      title: 'Review recovery case',
      description: 'Review the debtor engagement and determine the next recovery action.',
      scheduledFor: this.addDays(new Date(), 24),
      priority: 'medium',
      activityType: 'RECOVERY_REVIEW',
      meta: { callId: call._id, callLogId: log._id },
    });

    await this.createMessageSchedule(callCase, call.day + 1, new Date(), MessageType.RECOVERY);
  }

  private async handlePromiseToPay(call: Call, callCase: Case, log: CallLog, data: IPromiseToPay): Promise<void> {
    if (data.promisedAmount <= 0) throw new BadRequestException('Promised amount must be greater than zero.');
    if (data.promisedDate <= new Date()) throw new BadRequestException('Promised payment date must be in the future.');
    if (data.promisedAmount > callCase.outstandingBalance) {
      throw new BadRequestException('Promised amount cannot exceed the outstanding balance.');
    }
    if (data.paymentType === 'instalments')
      throw new BadRequestException('Use Part Payment Agreed for an instalment arrangement.');

    await this.updateRecoveryState(callCase, 'PROMISE_PENDING');

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          hold: true,
          holdUntil: data.promisedDate,
          nextAction: 'Verify promised payment',
          nextActionAt: data.promisedDate,
          lastOutcome: CallOutcome.PROMISE_TO_PAY,
          lastOutcomeAt: new Date(),
        },
      },
    );

    await this.createTask({
      callCase,
      title: 'Verify promise to pay',
      description: `Confirm payment of ${data.promisedAmount} on the promised date.`,
      scheduledFor: data.promisedDate,
      priority: 'high',
      activityType: 'PROMISE_TO_PAY_CHECK',
      meta: {
        promisedAmount: data.promisedAmount,
        promisedDate: data.promisedDate,
        paymentType: data.paymentType,
        paymentRoute: data.paymentRoute,
        callId: call._id,
        callLogId: log._id,
      },
    });

    const outcomeMessagePayload: ScheduledOutcomeMessage = {
      callCase,
      log,
      templateId: 'M03',
      dedupeKey: `M03:${String(log._id)}`,
      data: {
        AMOUNT: Number(data.promisedAmount),
        DATE: data.promisedDate,
      },
    };

    await this.createOutcomeMessageSchedule(outcomeMessagePayload);

    const config = this.getRecoveryConfig(callCase.classification);
    const nextCallDay = this.getNextDay(config?.calls ?? [], call.day);

    if (nextCallDay !== null) await this.createCallSchedule(callCase, nextCallDay, new Date());

    await this.createMessageSchedule(callCase, call.day + 1, new Date(), MessageType.RECOVERY);
  }

  private async handlePartPaymentAgreed(
    call: Call,
    callCase: Case,
    log: CallLog,
    data: IPartPaymentAgreed,
    outcome: CallOutcomeDocument | any,
  ): Promise<void> {
    if (data.numberOfInstalments <= 0 || data.amountPerInstalment <= 0 || data.totalAmount <= 0)
      throw new BadRequestException('Invalid payment plan amounts or instalment count.');
    if (data.firstDueDate <= new Date()) throw new BadRequestException('First instalment date must be in the future.');

    const calculatedTotal = data.numberOfInstalments * data.amountPerInstalment;
    if (Math.abs(calculatedTotal - data.totalAmount) > 0.01)
      throw new BadRequestException('Total amount must equal the sum of the instalments.');

    if (data.totalAmount > callCase.outstandingBalance)
      throw new BadRequestException('Payment plan cannot exceed the outstanding balance.');

    const frequency = this.mapPaymentFrequency(data.frequency);
    if (frequency === PaymentFrequency.CUSTOM)
      throw new BadRequestException('Custom require individual instalment dates.');

    const plan = await this.plan.create({
      caseId: callCase._id,
      outcomeId: outcome._id,
      merchantId: callCase.merchantId,
      customerId: callCase.customerId,
      numberOfInstalments: data.numberOfInstalments,
      amountPerInstalment: data.amountPerInstalment,
      totalAmount: data.totalAmount,
      frequency,
      status: PaymentPlanStatus.PENDING,
      firstDueDate: data.firstDueDate,
      meta: {
        balanceDifference: data.balanceDifference,
        callId: call._id,
        callLogId: log._id,
      },
    });

    const installmentRecords = Array.from({ length: data.numberOfInstalments }, (_, index) => ({
      planId: plan._id,
      caseId: callCase._id,
      instalmentNumber: index + 1,
      amount: data.amountPerInstalment,
      dueDate: this.getInstallmentDate(new Date(data.firstDueDate), index, frequency),
      status: InstallmentPaymentStatus.PENDING,
      generationStatus: PaymentGenerationStatus.NOT_GENERATED,
      reference: randomBytes(16).toString('hex'),
    }));

    await this.installment.createMany(installmentRecords);
    await this.outcome.findOneAndUpdate({ _id: outcome._id }, { $set: { refModel: 'PaymentPlan', refId: plan._id } });

    await this.updateRecoveryState(callCase, 'PLAN_PENDING');

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          hold: true,
          nextAction: 'Await payment plan approval',
          nextActionAt: new Date(),
          lastOutcome: CallOutcome.PART_PAYMENT_AGREED,
          lastOutcomeAt: new Date(),
        },
      },
    );

    const outcomeMessagePayload: ScheduledOutcomeMessage = {
      callCase,
      log,
      templateId: 'M06',
      dedupeKey: `M06:${String(log._id)}`,
    };

    await this.createOutcomeMessageSchedule(outcomeMessagePayload);

    const config = this.getRecoveryConfig(callCase.classification);
    const nextCallDay = this.getNextDay(config?.calls ?? [], call.day);

    if (nextCallDay !== null) await this.createCallSchedule(callCase, nextCallDay, new Date());

    await this.createTask({
      callCase,
      title: 'Review proposed payment plan',
      description: 'Review and approve or reject the payment arrangement agreed with the debtor.',
      scheduledFor: new Date(),
      priority: 'high',
      activityType: 'PAYMENT_PLAN_APPROVAL',
      meta: {
        planId: plan._id,
        outcomeId: outcome._id,
        numberOfInstalments: data.numberOfInstalments,
        amountPerInstalment: data.amountPerInstalment,
        totalAmount: data.totalAmount,
        frequency,
        firstDueDate: data.firstDueDate,
        balanceDifference: data.balanceDifference,
        callId: call._id,
        callLogId: log._id,
      },
    });
  }

  private async handleAlreadyPaid(
    call: Call,
    callCase: Case,
    log: CallLog,
    data: IAlreadyPaid,
    outcome: CallOutcomeDocument | any,
  ): Promise<void> {
    if (data.amount <= 0) throw new BadRequestException('Payment amount must be greater than zero.');
    if (data.paymentDate > new Date()) throw new BadRequestException('Payment date cannot be in the future.');

    const payment = await this.payment.create({
      merchantId: callCase.merchantId,
      customerId: callCase.customerId,
      caseId: callCase._id,
      type: 'card',
      amount: data.amount,
      amountPaid: 0,
      status: PaymentStatus.FLAGGED,
      receiptUrl: '',
      reference: data.reference ?? '',
      provider: data.channel,
      paymentUrl: '',
    });

    await this.outcome.findOneAndUpdate(
      { _id: outcome._id },
      {
        $set: {
          meta: {
            paymentId: payment._id,
            reconciliationStatus: 'pending',
            reportedPaymentDate: data.paymentDate,
            proofAvailable: data.proofAvailable,
            proofSubmissionMethod: data.proofSubmissionMethod,
          },
        },
      },
    );

    await this.updateRecoveryState(callCase, 'RECONCILIATION_OPEN');

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          hold: true,
          nextAction: 'Verify reported payment',
          nextActionAt: new Date(),
          lastOutcome: CallOutcome.ALREADY_PAID,
          lastOutcomeAt: new Date(),
        },
      },
    );

    const outcomeMessagePayload: ScheduledOutcomeMessage = {
      callCase,
      log,
      templateId: 'M08',
      dedupeKey: `M08:${String(log._id)}`,
    };

    await this.createOutcomeMessageSchedule(outcomeMessagePayload);

    const config = this.getRecoveryConfig(callCase.classification);
    const nextCallDay = this.getNextDay(config?.calls ?? [], call.day);

    if (nextCallDay !== null) await this.createCallSchedule(callCase, nextCallDay, new Date());

    await this.createTask({
      callCase,
      title: 'Verify reported payment',
      description:
        'The debtor claims payment has already been made. Reconcile the reported payment against the institution payment records.',
      scheduledFor: new Date(),
      priority: 'high',
      activityType: 'PAYMENT_RECONCILIATION',
      meta: {
        paymentId: payment._id,
        outcomeId: outcome._id,
        paymentDate: data.paymentDate,
        amount: data.amount,
        channel: data.channel,
        reference: data.reference,
        proofAvailable: data.proofAvailable,
        proofSubmissionMethod: data.proofSubmissionMethod,
        callId: call._id,
        callLogId: log._id,
      },
    });
  }

  private async handleCallBackLater(call: Call, callCase: Case, log: CallLog, data: ICallBackLater): Promise<void> {
    if (data.callbackDate <= new Date()) {
      throw new BadRequestException('Callback date must be in the future.');
    }

    await this.updateRecoveryState(callCase, 'CALLBACK_OPEN');

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          hold: true,
          holdUntil: data.callbackDate,
          nextAction: 'Call debtor back',
          nextActionAt: data.callbackDate,
          lastOutcome: CallOutcome.CALL_BACK_LATER,
          lastOutcomeAt: new Date(),
        },
      },
    );

    const outcomeMessagePayload: ScheduledOutcomeMessage = {
      callCase,
      log,
      templateId: 'M14',
      dedupeKey: `M14:${String(log._id)}`,
      data: {
        CALLBACK_DATE_TIME: `${formatDateNG(data.callbackDate)}${
          data.specificTime ? ` at ${data.specificTime}` : data.timeWindow ? ` (${data.timeWindow})` : ''
        }`,
      },
    };

    await this.createOutcomeMessageSchedule(outcomeMessagePayload);

    await this.createCallSchedule(callCase, call.day, new Date(data.callbackDate), true);

    await this.createCallbackTask(
      callCase,
      data.callbackDate,
      data.preferredNumber,
      `Call debtor back during ${data.timeWindow}${data.specificTime ? ` at ${data.specificTime}` : ''}.`,
      {
        callId: call._id,
        callLogId: log._id,
        timeWindow: data.timeWindow,
        specificTime: data.specificTime,
      },
    );
  }

  private async handleRefusedToPay(
    call: Call,
    callCase: Case,
    log: CallLog,
    data: IRefusedToPay,
    outcome: CallOutcomeDocument | any,
  ): Promise<void> {
    if (!data.reason) throw new BadRequestException('A refusal reason is required.');

    if (data.isDispute) {
      await this.handleDebtorDisputes(
        call,
        callCase,
        log,
        { disputedAmount: callCase.outstandingBalance, reason: data.reason },
        outcome,
      );

      return;
    }

    await this.updateRecoveryState(callCase, 'REFUSED_TO_PAY');
    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      { $set: { lastOutcome: CallOutcome.REFUSED_TO_PAY, lastOutcomeAt: new Date() } },
    );

    const config = this.getRecoveryConfig(callCase.classification);
    const nextCallDay = this.getNextDay(config?.calls ?? [], call.day);

    if (nextCallDay !== null) await this.createCallSchedule(callCase, nextCallDay, new Date());

    await this.createTask({
      callCase,
      title: 'Review refusal to pay',
      description: data.reason,
      scheduledFor: this.addDays(new Date(), 1),
      priority: 'high',
      activityType: 'REFUSAL_REVIEW',
      meta: {
        outcomeId: outcome._id,
        canPaySmallerAmount: data.canPaySmallerAmount,
        callId: call._id,
        callLogId: log._id,
      },
    });

    if (data.canPaySmallerAmount) {
      //ADD PAYMENT PLAN HERE

      await this.createTask({
        callCase,
        title: 'Agree revised payment arrangement',
        description:
          'The debtor indicated that a smaller amount may be possible. Contact the debtor to agree on specific instalment terms.',
        scheduledFor: this.addDays(new Date(), 1),
        priority: 'high',
        activityType: 'REVISED_PAYMENT_ARRANGEMENT',
        meta: { outcomeId: outcome._id, callId: call._id, callLogId: log._id },
      });
    }
  }

  private async handleDebtorDisputes(
    call: Call,
    callCase: Case,
    log: CallLog,
    data: IDebtorDisputes,
    outcome: CallOutcomeDocument | any,
  ): Promise<void> {
    //TODO SEND DEBTOR LINK FOR SUPPORTING DOCUMENT
    //TODO ENDPOINT TO ADJUST OR RESOLVE DISPUTE

    if (data.disputedAmount <= 0) throw new BadRequestException('Disputed amount must be greater than zero.');
    if (!data.reason) throw new BadRequestException('A dispute reason is required.');

    const dispute = await this.dispute.create({
      caseId: callCase._id,
      callId: call._id,
      merchantId: callCase.merchantId,
      customerId: callCase.customerId,
      outcomeId: outcome._id,
      note: data.reason,
      disputedAmount: data.disputedAmount,
      status: DisputeStatus.OPEN,
    });

    await this.updateRecoveryState(callCase, 'DISPUTE_OPEN');

    await this.outcome.findOneAndUpdate({ _id: outcome._id }, { $set: { refModel: 'Dispute', refId: dispute._id } });

    await this.cases.findOneAndUpdate(
      { _id: callCase._id },
      {
        $set: {
          hold: true,
          paused: true,
          pauseReason: 'Debtor dispute under review',
          pausedAt: new Date(),
          nextAction: 'Review debtor dispute',
          nextActionAt: new Date(),
          lastOutcome: CallOutcome.DEBTOR_DISPUTES,
          lastOutcomeAt: new Date(),
        },
      },
    );

    const outcomeMessagePayload: ScheduledOutcomeMessage = {
      callCase,
      log,
      templateId: 'M07',
      dedupeKey: `M07:${String(log._id)}`,
    };

    await this.createOutcomeMessageSchedule(outcomeMessagePayload);

    const config = this.getRecoveryConfig(callCase.classification);
    const nextCallDay = this.getNextDay(config?.calls ?? [], call.day);

    if (nextCallDay !== null) await this.createCallSchedule(callCase, nextCallDay, new Date());

    await this.createTask({
      callCase,
      title: 'Review debtor dispute',
      description: data.reason,
      scheduledFor: new Date(),
      priority: 'high',
      activityType: 'DEBTOR_DISPUTE_REVIEW',
      meta: {
        disputeId: dispute._id,
        outcomeId: outcome._id,
        disputedAmount: data.disputedAmount,
        supportingDocuments: data.supportingDocuments,
        debtorStatement: data.debtorStatement,
        callId: call._id,
        callLogId: log._id,
      },
    });
  }
}
