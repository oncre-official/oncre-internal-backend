import { ForbiddenException } from '@nestjs/common';

import { chain, errorOf, id, mockRepo } from '@on/test-utils/mocks';

import { smsAlertMessage } from './helpers/sms-alert';
import { InsufficientFundsException } from './ledger.service';
import { SmsAlertService } from './sms-alert.service';
import {
  EntryDirection,
  EntryType,
  SmsAlertKind,
  SmsAlertStatus,
  SmsFeeStatus,
  SystemWalletCode,
  WalletKind,
} from './types/wallet.interface';

const mockConfig = { smsAlerts: { fee: 6 }, kyc: { hashSecret: 'test-secret' }, providers: {} };
// read when the code runs, so each test can change the fee
jest.mock('@on/config', () => ({
  get config() {
    return mockConfig;
  },
}));

const SYSTEM = {
  [SystemWalletCode.FEES]: id(),
  [SystemWalletCode.EXTERNAL]: id(),
};
const FEE = 600;

function setup(walletOverrides: Record<string, unknown> = {}) {
  const userId = id();
  const wallet = {
    _id: id(),
    kind: WalletKind.MERCHANT,
    merchantId: id(),
    userId,
    provider: 'paga',
    accountReference: 'ONCRE-MER-00007',
    availableBalance: 120_450 * 100,
    lockedBalance: 0,
    smsAlerts: true,
    ...walletOverrides,
  };

  const walletRepo = mockRepo();
  walletRepo.findOne.mockResolvedValue(wallet);
  walletRepo.findById.mockResolvedValue(wallet);
  walletRepo.updateOne.mockResolvedValue({});

  let claimed: any = null;
  const smsAlertModel = { findOneAndUpdate: jest.fn(() => chain(claimed)), find: jest.fn(() => chain([])) };
  const alerts = mockRepo({ smsAlertModel } as any);
  alerts.updateOne.mockResolvedValue({});

  const user = mockRepo();
  user.findById.mockResolvedValue({ _id: userId, countryCode: '234', phone: '8012345678' });

  const journals: any[] = [];
  const ledger = {
    post: jest.fn((journal: any) => {
      journals.push(journal);
      return Promise.resolve();
    }),
    systemWalletId: jest.fn((code: SystemWalletCode) => Promise.resolve(SYSTEM[code])),
  };

  const adapter = {
    charge: jest.fn().mockResolvedValue({ ok: true, duplicate: false }),
    topUp: jest.fn().mockResolvedValue({ ok: true, duplicate: false }),
  };
  const provider = { use: jest.fn(() => adapter) };
  const sms = { send: jest.fn().mockResolvedValue({ provider: 'termii', messageId: 'MSG-1' }) };

  const service = new SmsAlertService(alerts, walletRepo, user, ledger as any, provider as any, sms as any);

  const alert = (overrides: Record<string, unknown> = {}) => ({
    _id: id(),
    key: 'IN-1',
    walletId: wallet._id,
    merchantId: wallet.merchantId,
    userId,
    kind: SmsAlertKind.CREDIT,
    amount: 85_000 * 100,
    label: 'Case payment',
    message: 'OnCRE Credit: NGN85,000.00 | Case payment | Bal: NGN120,450.00 | 09-Dec 14:32',
    status: SmsAlertStatus.PENDING,
    fee: FEE,
    feeStatus: SmsFeeStatus.PENDING,
    attempts: 0,
    ...overrides,
  });

  return {
    service,
    wallet,
    walletRepo,
    alerts,
    smsAlertModel,
    user,
    ledger,
    journals,
    adapter,
    sms,
    alert,
    claim: (doc: any) => (claimed = doc),
  };
}

const lines = (journal: any) => journal.lines.map((row: any) => [String(row.walletId), row.direction, row.amount]);
const sets = (repo: any) => repo.updateOne.mock.calls.map((call: any[]) => call[1].$set ?? {});

describe('SmsAlertService', () => {
  beforeEach(() => {
    mockConfig.smsAlerts.fee = 6;
  });

  describe('message', () => {
    it('reads like a bank alert, in Lagos time', () => {
      const at = new Date('2026-12-09T13:32:00Z');

      expect(smsAlertMessage(SmsAlertKind.CREDIT, 8_500_000, 'Case payment', 12_045_000, at)).toBe(
        'OnCRE Credit: NGN85,000.00 | Case payment | Bal: NGN120,450.00 | 09-Dec 14:32',
      );
      expect(smsAlertMessage(SmsAlertKind.DEBIT, 505_000, 'Withdrawal to GTB ****1234', 0, at)).toContain(
        'OnCRE Debit: NGN5,050.00',
      );
    });
  });

  describe('queueing', () => {
    it('does nothing when the merchant has not turned SMS alerts on', async () => {
      const t = setup({ smsAlerts: false });

      await t.service.queue({ key: 'IN-1', wallet: t.wallet as any, kind: SmsAlertKind.CREDIT, amount: 1, label: 'x' });

      expect(t.alerts.create).not.toHaveBeenCalled();
    });

    it('saves the alert with the fee and the message, then sends it', async () => {
      const t = setup();
      const process = jest.spyOn(t.service, 'process').mockResolvedValue();

      await t.service.queue({
        key: 'IN-1',
        wallet: t.wallet as any,
        kind: SmsAlertKind.CREDIT,
        amount: 8_500_000,
        label: 'Case payment from CHIDI OKEKE',
      });

      expect(t.alerts.create).toHaveBeenCalledWith(
        expect.objectContaining({
          key: 'IN-1',
          status: SmsAlertStatus.PENDING,
          fee: FEE,
          feeStatus: SmsFeeStatus.PENDING,
          message: expect.stringMatching(
            /^OnCRE Credit: NGN85,000\.00 \| Case payment from CHIDI OKEKE \| Bal: NGN120,450\.00 \| /,
          ),
        }),
      );
      expect(process).toHaveBeenCalled();
    });

    it('a repeated event does not make a second alert', async () => {
      const t = setup();
      const process = jest.spyOn(t.service, 'process').mockResolvedValue();
      t.alerts.create.mockRejectedValue({ code: 11000 });

      await t.service.queue({ key: 'IN-1', wallet: t.wallet as any, kind: SmsAlertKind.CREDIT, amount: 1, label: 'x' });

      expect(process).not.toHaveBeenCalled();
    });

    it('free when SMS_ALERT_FEE is 0', async () => {
      mockConfig.smsAlerts.fee = 0;
      const t = setup();
      jest.spyOn(t.service, 'process').mockResolvedValue();

      await t.service.queue({ key: 'IN-1', wallet: t.wallet as any, kind: SmsAlertKind.CREDIT, amount: 1, label: 'x' });

      expect(t.alerts.create).toHaveBeenCalledWith(expect.objectContaining({ fee: 0, feeStatus: SmsFeeStatus.FREE }));
    });

    it('a withdrawal alert waits for the bank, but its fee is taken straight away', async () => {
      const t = setup();
      const process = jest.spyOn(t.service, 'process').mockResolvedValue();

      await t.service.queue({
        key: 'WD-1-DEBIT',
        wallet: t.wallet as any,
        kind: SmsAlertKind.DEBIT,
        amount: 505_000,
        label: 'Withdrawal',
        waiting: true,
      });

      const saved = t.alerts.create.mock.calls[0][0];
      expect(saved.status).toBe(SmsAlertStatus.WAITING);
      expect(saved.message).toBeUndefined();
      expect(process).toHaveBeenCalled();
    });

    it('never throws into the payment that queued it', async () => {
      const t = setup();
      t.alerts.create.mockRejectedValue(new Error('db down'));

      await expect(
        t.service.queue({ key: 'IN-1', wallet: t.wallet as any, kind: SmsAlertKind.CREDIT, amount: 1, label: 'x' }),
      ).resolves.toBeUndefined();
    });
  });

  describe('charging and sending', () => {
    it('takes the fee in the ledger, locks it, charges paga, unlocks, then sends', async () => {
      const t = setup();
      const alert = t.alert();
      t.claim(alert);

      await t.service.process(alert._id);

      const ref = String(alert._id);
      expect(t.journals).toHaveLength(1);
      expect(t.journals[0]).toMatchObject({ journalId: `SMS-${ref}-FEE`, type: EntryType.SMS_CHARGE });
      expect(lines(t.journals[0])).toEqual([
        [String(t.wallet._id), EntryDirection.DEBIT, FEE],
        [String(SYSTEM[SystemWalletCode.FEES]), EntryDirection.CREDIT, FEE],
      ]);
      expect(t.walletRepo.updateOne).toHaveBeenCalledWith({ _id: t.wallet._id }, { $inc: { lockedBalance: FEE } });
      expect(t.adapter.charge).toHaveBeenCalledWith(
        expect.objectContaining({ referenceNumber: `SMS-${ref}-FEE`, amount: FEE }),
      );
      expect(t.walletRepo.updateOne).toHaveBeenCalledWith(
        { _id: t.wallet._id },
        { $inc: { lockedBalance: -FEE }, $set: { reconcileDue: true } },
      );
      expect(t.sms.send).toHaveBeenCalledWith('2348012345678', alert.message);
      expect(sets(t.alerts)).toContainEqual({ feeStatus: SmsFeeStatus.CHARGED });
      expect(sets(t.alerts)).toContainEqual(
        expect.objectContaining({ status: SmsAlertStatus.SENT, messageId: 'MSG-1' }),
      );
    });

    it("paga's own charge for moving the fee is recorded as a bank charge", async () => {
      const t = setup();
      t.adapter.charge.mockResolvedValue({ ok: true, duplicate: false, fee: 1075 });
      const alert = t.alert();
      t.claim(alert);

      await t.service.process(alert._id);

      const pagaFee = t.journals.find((journal) => journal.journalId === `SMS-${String(alert._id)}-PAGAFEE`);
      expect(pagaFee.type).toBe(EntryType.BANK_FEE);
      expect(lines(pagaFee)).toEqual([
        [String(t.wallet._id), EntryDirection.DEBIT, 1075],
        [String(SYSTEM[SystemWalletCode.EXTERNAL]), EntryDirection.CREDIT, 1075],
      ]);
    });

    it('not enough balance for the fee: nothing charged, the alert still goes out', async () => {
      const t = setup();
      t.ledger.post.mockRejectedValueOnce(new InsufficientFundsException());
      const alert = t.alert();
      t.claim(alert);

      await t.service.process(alert._id);

      expect(t.adapter.charge).not.toHaveBeenCalled();
      expect(t.walletRepo.updateOne).not.toHaveBeenCalled();
      expect(sets(t.alerts)).toContainEqual({ feeStatus: SmsFeeStatus.SKIPPED });
      expect(t.sms.send).toHaveBeenCalled();
    });

    it('paga refuses the fee: given back in the ledger and unlocked, the alert still goes out', async () => {
      const t = setup();
      t.adapter.charge.mockResolvedValue({ ok: false, duplicate: false, failureReason: 'insufficient' });
      const alert = t.alert();
      t.claim(alert);

      await t.service.process(alert._id);

      expect(t.journals.map((journal) => journal.journalId)).toEqual([
        `SMS-${String(alert._id)}-FEE`,
        `SMS-${String(alert._id)}-REFUND`,
      ]);
      expect(lines(t.journals[1])).toEqual([
        [String(SYSTEM[SystemWalletCode.FEES]), EntryDirection.DEBIT, FEE],
        [String(t.wallet._id), EntryDirection.CREDIT, FEE],
      ]);
      expect(t.walletRepo.updateOne).toHaveBeenCalledWith(
        { _id: t.wallet._id },
        { $inc: { lockedBalance: -FEE }, $set: { reconcileDue: true } },
      );
      expect(sets(t.alerts)).toContainEqual({ feeStatus: SmsFeeStatus.SKIPPED });
      expect(t.sms.send).toHaveBeenCalled();
    });

    it('an unclear paga reply is retried later, the SMS waits', async () => {
      const t = setup();
      t.adapter.charge.mockResolvedValue({ ok: false, duplicate: false, uncertain: true, failureReason: 'timeout' });
      const alert = t.alert();
      t.claim(alert);

      await t.service.process(alert._id);

      expect(t.sms.send).not.toHaveBeenCalled();
      expect(sets(t.alerts)).toContainEqual(expect.objectContaining({ attempts: 1, nextAttemptAt: expect.any(Date) }));
    });

    it('a retry skips the fee already taken', async () => {
      const t = setup();
      const alert = t.alert({ feeStatus: SmsFeeStatus.CHARGED, feePostedAt: new Date(), feeChargedAt: new Date() });
      t.claim(alert);

      await t.service.process(alert._id);

      expect(t.journals).toHaveLength(0);
      expect(t.adapter.charge).not.toHaveBeenCalled();
      expect(t.sms.send).toHaveBeenCalled();
    });

    it('a waiting withdrawal alert only takes the fee, nothing is sent yet', async () => {
      const t = setup();
      const alert = t.alert({ status: SmsAlertStatus.WAITING, message: undefined });
      t.claim(alert);

      await t.service.process(alert._id);

      expect(t.adapter.charge).toHaveBeenCalled();
      expect(t.sms.send).not.toHaveBeenCalled();
    });

    it('after 5 failed sends it gives up and the fee is due back', async () => {
      const t = setup();
      t.sms.send.mockRejectedValue(new Error('Unable to send SMS at this time.'));
      const alert = t.alert({
        attempts: 4,
        feeStatus: SmsFeeStatus.CHARGED,
        feePostedAt: new Date(),
        feeChargedAt: new Date(),
      });
      t.claim(alert);

      await t.service.process(alert._id);

      expect(sets(t.alerts)).toContainEqual(
        expect.objectContaining({ attempts: 5, status: SmsAlertStatus.FAILED, refundDue: true }),
      );
    });
  });

  describe('giving the fee back', () => {
    it('refunds paga and the ledger, but not paga’s own charge', async () => {
      const t = setup();
      const alert = t.alert({
        status: SmsAlertStatus.FAILED,
        refundDue: true,
        feeStatus: SmsFeeStatus.CHARGED,
        feePostedAt: new Date(),
        feeLockedAt: new Date(),
        feeChargeTriedAt: new Date(),
        feeChargedAt: new Date(),
        feeUnlockedAt: new Date(),
        providerFee: 1075,
        providerFeePostedAt: new Date(),
      });
      t.claim(alert);

      await t.service.process(alert._id);

      const ref = String(alert._id);
      expect(t.adapter.topUp).toHaveBeenCalledWith(
        expect.objectContaining({ referenceNumber: `SMS-${ref}-REFUND`, amount: FEE }),
      );
      expect(t.journals.map((journal) => journal.journalId)).toEqual([`SMS-${ref}-REFUND`]);
      expect(sets(t.alerts)).toContainEqual({ feeStatus: SmsFeeStatus.REFUNDED });
      expect(t.sms.send).not.toHaveBeenCalled();
    });

    it('never heard back from paga on the charge: asks again with the same reference, then refunds', async () => {
      const t = setup();
      const alert = t.alert({
        status: SmsAlertStatus.CANCELLED,
        refundDue: true,
        feePostedAt: new Date(),
        feeLockedAt: new Date(),
        feeChargeTriedAt: new Date(),
      });
      t.claim(alert);

      await t.service.process(alert._id);

      const ref = String(alert._id);
      expect(t.adapter.charge).toHaveBeenCalledWith(expect.objectContaining({ referenceNumber: `SMS-${ref}-FEE` }));
      expect(t.adapter.topUp).toHaveBeenCalledWith(expect.objectContaining({ referenceNumber: `SMS-${ref}-REFUND` }));
      expect(t.walletRepo.updateOne).toHaveBeenCalledWith(
        { _id: t.wallet._id },
        { $inc: { lockedBalance: -FEE }, $set: { reconcileDue: true } },
      );
    });

    it('a refused refund is kept for the next run', async () => {
      const t = setup();
      t.adapter.topUp.mockResolvedValue({ ok: false, duplicate: false, failureReason: 'down' });
      const alert = t.alert({
        status: SmsAlertStatus.CANCELLED,
        refundDue: true,
        feeStatus: SmsFeeStatus.CHARGED,
        feePostedAt: new Date(),
        feeChargedAt: new Date(),
      });
      t.claim(alert);

      await t.service.process(alert._id);

      expect(t.journals).toHaveLength(0);
      expect(sets(t.alerts)).toContainEqual(expect.objectContaining({ attempts: 1, nextAttemptAt: expect.any(Date) }));
      expect(t.alerts.updateOne).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ $unset: { refundDue: 1 } }),
      );
    });

    it('cancel marks a waiting alert cancelled with its fee due back', async () => {
      const t = setup();
      jest.spyOn(t.service, 'process').mockResolvedValue();

      await t.service.cancel('WD-1-DEBIT');

      expect(t.alerts.updateOne).toHaveBeenCalledWith(
        { key: 'WD-1-DEBIT', status: { $in: [SmsAlertStatus.WAITING, SmsAlertStatus.PENDING] } },
        { $set: { status: SmsAlertStatus.CANCELLED, refundDue: true, nextAttemptAt: expect.any(Date) } },
      );
    });

    it('release turns a waiting alert into one ready to send, with the balance now', async () => {
      const t = setup();
      jest.spyOn(t.service, 'process').mockResolvedValue();
      t.alerts.findOne.mockResolvedValue(
        t.alert({ status: SmsAlertStatus.WAITING, kind: SmsAlertKind.DEBIT, amount: 505_000, message: undefined }),
      );

      await t.service.release('WD-1-DEBIT');

      const [, update] = t.alerts.updateOne.mock.calls[0];
      expect(update.$set.status).toBe(SmsAlertStatus.PENDING);
      expect(update.$set.message).toMatch(/^OnCRE Debit: NGN5,050\.00 \| Case payment \| Bal: NGN120,450\.00/);
    });
  });

  describe('settings', () => {
    it('off by default, shows the fee', async () => {
      const t = setup({ smsAlerts: undefined });

      const result = await t.service.getSettings(t.wallet.userId);

      expect(result.data).toEqual({ smsAlerts: false, fee: 6, available: true });
    });

    it('no wallet yet: can read, cannot turn on', async () => {
      const t = setup();
      t.walletRepo.findOne.mockResolvedValue(null);

      expect((await t.service.getSettings(id())).data).toEqual({ smsAlerts: false, fee: 6, available: false });
      expect(await errorOf(t.service.updateSettings(id(), true))).toBeInstanceOf(ForbiddenException);
    });

    it('turns it on', async () => {
      const t = setup({ smsAlerts: false });

      const result = await t.service.updateSettings(t.wallet.userId, true);

      expect(t.walletRepo.updateOne).toHaveBeenCalledWith({ _id: t.wallet._id }, { $set: { smsAlerts: true } });
      expect(result.data.smsAlerts).toBe(true);
    });
  });
});
