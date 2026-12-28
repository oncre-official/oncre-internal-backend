import { Logger } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { LogService } from '@on/app/log/log.service';
import { AuditAction, AuditModule, AuditStatus } from '@on/app/log/type/audit-log.interface';
import type { UserDocument } from '@on/app/user/model/user.model';

import type { Request } from 'express';

const logger = new Logger('StaffAudit');

export interface IStaffMoneyAction {
  action: AuditAction;
  description: string;
  recordType: string;
  recordId?: string;
  recordReference?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Runs a staff action that moves or unlocks money and writes it to the audit log, whether it worked or not.
 * A broken audit write never blocks the action itself, it only gets logged.
 */
export async function auditStaffMoneyAction<T>(
  log: LogService,
  staff: UserDocument,
  req: Request,
  entry: IStaffMoneyAction,
  work: () => Promise<T>,
): Promise<T> {
  const write = async (status: AuditStatus, extra?: Record<string, unknown>) => {
    try {
      await log.record(staff, {
        action: entry.action,
        module: AuditModule.PAYMENT,
        description: entry.description,
        status,
        recordType: entry.recordType,
        // ids come from the url, a bad one would make the whole audit write fail
        recordId: entry.recordId && ObjectId.isValid(entry.recordId) ? entry.recordId : undefined,
        recordReference: entry.recordReference,
        metadata: { ...entry.metadata, ...extra },
        ip: req.ip,
        userAgent: req.get?.('user-agent'),
      });
    } catch (error) {
      logger.error(`Could not write audit log for "${entry.description}": ${(error as Error)?.message}`);
    }
  };

  try {
    const result = await work();
    await write(AuditStatus.SUCCESS);
    return result;
  } catch (error) {
    await write(AuditStatus.FAILED, { error: (error as Error)?.message });
    throw error;
  }
}
