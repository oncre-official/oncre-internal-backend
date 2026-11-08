import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { CallRepository } from '@on/app/call/repository/call.repository';
import { OutcomeService } from '@on/app/call/service/outcome.service';
import { CaseRepository } from '@on/app/case/repository/case.repository';
import { CaseStatus, RecoveryScheduleStatus } from '@on/app/case/types/index.interface';
import { MessageRepository } from '@on/app/message/repository/message.repository';
import { TaskRepository } from '@on/app/task/repository/task.repository';

const BATCH_SIZE = 200;
const MAX_BATCHES = 20;
const LOCK_MINUTES = 15;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    private readonly call: CallRepository,
    private readonly task: TaskRepository,
    private readonly cases: CaseRepository,
    private readonly outcome: OutcomeService,
    private readonly message: MessageRepository,
  ) {}

  @Cron('*/10 * * * *', { name: 'scheduler', timeZone: 'Africa/Lagos' })
  async processInitialSchedules(): Promise<void> {
    this.logger.log('Starting recovery call scheduling');

    let processed = 0;
    let failed = 0;

    try {
      for (let batch = 0; batch < MAX_BATCHES; batch++) {
        const pendingCases = await this.cases.aggregate([
          { $match: this.getPendingCasesQuery() },
          { $sort: { createdAt: 1 } },
          { $limit: BATCH_SIZE },
          {
            $project: {
              _id: 1,
              caseId: 1,
              merchantId: 1,
              customerId: 1,
              classification: 1,
              agentId: 1,
              supervisorId: 1,
              schedule: 1,
              activatedAt: 1,
              createdAt: 1,
            },
          },
        ]);

        if (!pendingCases.length) break;

        for (const recoveryCase of pendingCases) {
          try {
            if (await this.scheduleInitialCase(recoveryCase)) processed++;
          } catch (error: any) {
            failed++;

            this.logger.error(
              `Failed to generate schedules for case ${recoveryCase.caseId}: ${error.message}`,
              error.stack,
            );
          }
        }

        if (pendingCases.length < BATCH_SIZE) break;
      }

      this.logger.log(`Recovery schedule generation completed. Processed: ${processed}, Failed: ${failed}`);
    } catch (error: any) {
      this.logger.error(`Recovery schedule generation cron failed: ${error.message}`, error.stack);
    }
  }

  /**
   * PRIVATE METHODS
   */

  private getPendingCasesQuery(): Record<string, any> {
    const now = new Date();

    return {
      status: { $nin: [CaseStatus.PAID_IN_FULL_CLOSED] },
      paused: { $ne: true },
      hold: { $ne: true },
      $and: [
        {
          $or: [
            { 'schedule.scheduledAt': { $exists: false } },
            { 'schedule.scheduledAt': null },
            { 'schedule.status': RecoveryScheduleStatus.FAILED },
          ],
        },
        {
          $or: [
            { 'schedule.lockUntil': { $exists: false } },
            { 'schedule.lockUntil': null },
            { 'schedule.lockUntil': { $lte: now } },
          ],
        },
      ],
    };
  }

  private async scheduleInitialCase(recoveryCase: any): Promise<boolean> {
    const config = this.outcome.getRecoveryConfig(recoveryCase.classification);

    if (!config) {
      this.logger.warn(`No recovery configuration found for ${recoveryCase.caseId}`);
      return false;
    }

    const now = new Date();
    const lockUntil = new Date(now.getTime() + LOCK_MINUTES * 60 * 1000);

    const claimedCase: any = await this.cases.findOneAndUpdate(
      {
        _id: recoveryCase._id,
        status: { $nin: [CaseStatus.PAID_IN_FULL_CLOSED] },
        paused: { $ne: true },
        hold: { $ne: true },
        $and: [
          {
            $or: [
              { 'schedule.scheduledAt': { $exists: false } },
              { 'schedule.scheduledAt': null },
              { 'schedule.status': RecoveryScheduleStatus.FAILED },
            ],
          },
          {
            $or: [
              { 'schedule.lockUntil': { $exists: false } },
              { 'schedule.lockUntil': null },
              { 'schedule.lockUntil': { $lte: now } },
            ],
          },
        ],
      },
      {
        $set: {
          'schedule.engine': recoveryCase.classification,
          'schedule.duration': config.duration,
          'schedule.status': RecoveryScheduleStatus.PROCESSING,
          'schedule.lockedAt': now,
          'schedule.lockUntil': lockUntil,
        },
        $inc: { 'schedule.attempts': 1 },
      },
    );

    if (!claimedCase) return false;

    try {
      const baseDate = claimedCase.activatedAt ?? claimedCase.createdAt ?? new Date(Date.now() - SEVEN_DAYS_MS);

      if ((config.calls ?? []).includes(1)) await this.outcome.createCallSchedule(claimedCase, 1, baseDate);

      if ((config.messages ?? []).includes(1)) await this.outcome.createMessageSchedule(claimedCase, 1, baseDate);

      const dayOneTask = (config.tasks ?? []).find((item) => item.day === 1);
      if (dayOneTask) await this.outcome.createTaskSchedule(claimedCase, dayOneTask, baseDate);

      const [callTotal, messageTotal, taskTotal] = await Promise.all([
        this.call.count({ caseId: claimedCase._id }),
        this.message.count({ caseId: claimedCase._id }),
        this.task.count({ caseId: claimedCase._id }),
      ]);

      const updated = await this.cases.findOneAndUpdate(
        { _id: claimedCase._id, 'schedule.lockUntil': lockUntil },
        {
          $set: {
            'schedule.call.scheduled': (config.calls ?? []).includes(1),
            'schedule.call.scheduledAt': now,
            'schedule.call.total': callTotal,

            'schedule.messaging.scheduled': (config.messages ?? []).includes(1),
            'schedule.messaging.scheduledAt': now,
            'schedule.messaging.total': messageTotal,

            'schedule.task.scheduled': (config.tasks ?? []).some((item) => item.day === 1),
            'schedule.task.scheduledAt': now,
            'schedule.task.total': taskTotal,

            'schedule.scheduledAt': now,
            'schedule.lastAttemptAt': now,
            'schedule.status': RecoveryScheduleStatus.PARTIALLY_SCHEDULED,
          },
          $unset: {
            'schedule.lockedAt': 1,
            'schedule.lockUntil': 1,
            'schedule.lastError': 1,
          },
        },
      );

      if (!updated) throw new BadRequestException('Could not finalize case call scheduling');

      this.logger.log(`Initial Day 1 activities scheduled for ${claimedCase.caseId}`);

      return true;
    } catch (error: any) {
      await this.cases.findOneAndUpdate(
        { _id: claimedCase._id, 'schedule.lockUntil': lockUntil },
        {
          $set: {
            'schedule.status': RecoveryScheduleStatus.FAILED,
            'schedule.lastError': error.message,
            'schedule.lastAttemptAt': new Date(),
          },
          $unset: { 'schedule.lockedAt': 1, 'schedule.lockUntil': 1 },
        },
      );

      throw error;
    }
  }
}
