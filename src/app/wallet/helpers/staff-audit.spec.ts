import { ObjectId } from 'mongodb';

import { LogService } from '@on/app/log/log.service';
import { AuditAction, AuditModule, AuditStatus } from '@on/app/log/type/audit-log.interface';
import type { UserDocument } from '@on/app/user/model/user.model';

import { auditStaffMoneyAction } from './staff-audit';

import type { Request } from 'express';

describe('auditStaffMoneyAction', () => {
  const staff = { _id: new ObjectId(), email: 'staff@oncre.test' } as unknown as UserDocument;
  const req = { ip: '10.0.0.1', get: (name: string) => (name === 'user-agent' ? 'jest' : undefined) } as Request;
  const entry = {
    action: AuditAction.APPROVE,
    description: 'Resumed withdrawals on wallet',
    recordType: 'wallet',
    recordId: new ObjectId().toHexString(),
  };

  let record: jest.Mock;
  let log: LogService;

  beforeEach(() => {
    record = jest.fn().mockResolvedValue(undefined);
    log = { record } as unknown as LogService;
  });

  it('records a successful action with who did it and from where', async () => {
    const result = await auditStaffMoneyAction(log, staff, req, entry, () => Promise.resolve('done'));

    expect(result).toBe('done');
    expect(record).toHaveBeenCalledWith(
      staff,
      expect.objectContaining({
        action: AuditAction.APPROVE,
        module: AuditModule.PAYMENT,
        status: AuditStatus.SUCCESS,
        recordId: entry.recordId,
        ip: '10.0.0.1',
        userAgent: 'jest',
      }),
    );
  });

  it('records a failed action with the reason and still throws it', async () => {
    await expect(
      auditStaffMoneyAction(log, staff, req, entry, () => Promise.reject(new Error('Wallet not found.'))),
    ).rejects.toThrow('Wallet not found.');

    expect(record).toHaveBeenCalledWith(
      staff,
      expect.objectContaining({ status: AuditStatus.FAILED, metadata: { error: 'Wallet not found.' } }),
    );
  });

  it('a broken audit write does not undo or block the action', async () => {
    record.mockRejectedValue(new Error('db down'));

    await expect(auditStaffMoneyAction(log, staff, req, entry, () => Promise.resolve('done'))).resolves.toBe('done');
  });

  it('drops a record id that is not a valid id instead of failing the write', async () => {
    await auditStaffMoneyAction(log, staff, req, { ...entry, recordId: 'not-an-id' }, () => Promise.resolve('done'));

    expect(record.mock.calls[0][1].recordId).toBeUndefined();
  });
});

describe('LogService.record', () => {
  it('saves details under meta, the field the schema has, and the staff email as userName', async () => {
    const create = jest.fn().mockResolvedValue(undefined);
    const service = Object.create(LogService.prototype) as LogService;
    Object.assign(service, { auditLog: { create } });
    const staff = { _id: new ObjectId(), email: 'staff@oncre.test' } as unknown as UserDocument;

    await service.record(staff, {
      action: AuditAction.UPDATE,
      module: AuditModule.PAYMENT,
      description: 'x',
      metadata: { note: 'checked with Paga' },
    });

    const saved = create.mock.calls[0][0];
    expect(saved.meta).toEqual({ note: 'checked with Paga' });
    expect(saved).not.toHaveProperty('metadata');
    expect(saved.userName).toBe('staff@oncre.test');
  });
});
