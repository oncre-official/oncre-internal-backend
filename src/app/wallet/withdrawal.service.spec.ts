import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';

import { NotificationType } from '@on/app/notification/types/notification.interface';
import { PayoutStatus } from '@on/services/wallet/type';
import { bodyOf, chain, errorOf, id, mockRepo } from '@on/test-utils/mocks';

import { InsufficientFundsException } from './ledger.service';
import {
  EntryDirection,
  EntryType,
  ReviewOutcome,
  SmsAlertKind,
  SystemWalletCode,
  WalletStatus,
  WithdrawalStatus,
} from './types/wallet.interface';
import { WithdrawalService } from './withdrawal.service';

jest.mock('@on/config', () => ({
  config: { kyc: { hashSecret: 'test-secret' }, app: { baseUrl: 'https://api.test' }, providers: {} },
}));

const SYSTEM = {
  [SystemWalletCode.EXTERNAL]: id(),
  [SystemWalletCode.PAYOUTS]: id(),
};

// ₦50,000 + ₦53.75 bank charge
const AMOUNT = 50_000 * 100;
const FEE = 5375;
const TOTAL = AMOUNT + FEE;

function setup(walletOverrides: Record<string, unknown> = {}) {
  const userId = id();
  const wallet = {
    _id: id(),
    merchantId: id(),
    userId,
    provider: 'paga',
    accountReference: 'ONCRE-MER-00007',
    status: WalletStatus.ACTIVE,
    availableBalance: 100_000 * 100,
    lockedBalance: 0,
    withdrawalsPaused: false,
    ...walletOverrides,
  };

  const walletRepo = mockRepo();
  walletRepo.findOne.mockResolvedValue(wallet);
  walletRepo.findById.mockResolvedValue(wallet);
  walletRepo.updateOne.mockResolvedValue({});

  let claimed: any;
  const withdrawalModel = {
    findOneAndUpdate: jest.fn(() => chain(claimed)),
    find: jest.fn(() => chain([])),
  };
  const withdrawal = mockRepo({ withdrawalModel } as any);
  withdrawal.updateOne.mockResolvedValue({});

  const journals: any[] = [];
  const ledger = {
    post: jest.fn((journal: any) => {
      journals.push(journal);
      return Promise.resolve();
    }),
    isPosted: jest.fn((journalId: string) => Promise.resolve(journals.some((j) => j.journalId === journalId))),
    systemWalletId: jest.fn((code: SystemWalletCode) => Promise.resolve(SYSTEM[code])),
  };

  const adapter = {
    listBanks: jest.fn().mockResolvedValue([{ id: 'bank-access', name: 'Access Bank' }]),
    checkBankAccount: jest.fn().mockResolvedValue({ accountName: 'OKAFOR CHINEDU EMEKA', fee: FEE }),
    charge: jest.fn().mockResolvedValue({ ok: true, duplicate: false }),
    topUp: jest.fn().mockResolvedValue({ ok: true, duplicate: false }),
    payout: jest.fn().mockResolvedValue({ status: PayoutStatus.PENDING, providerReference: 'RP658' }),
    getPayoutStatus: jest.fn().mockResolvedValue({ status: PayoutStatus.PENDING }),
    parsePayoutWebhook: jest.fn(),
  };
  const provider = { use: jest.fn(() => adapter) };

  const kyc = mockRepo();
  kyc.findOne.mockResolvedValue({ verifiedName: { firstName: 'CHINEDU', lastName: 'OKAFOR' } });
  const onboarding = { verifyPin: jest.fn().mockResolvedValue(undefined) };
  const notification = { notify: jest.fn().mockResolvedValue(undefined) };

  const smsAlerts = {
    feeFor: jest.fn().mockReturnValue(0),
    queue: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    cancel: jest.fn().mockResolvedValue(undefined),
  };

  const service = new WithdrawalService(
    walletRepo,
    withdrawal,
    ledger as any,
    provider as any,
    kyc,
    onboarding as any,
    notification as any,
    smsAlerts as any,
  );

  const item = (overrides: Record<string, unknown> = {}) => ({
    _id: id(),
    reference: 'WD-1',
    merchantId: wallet.merchantId,
    userId,
    walletId: wallet._id,
    provider: 'paga',
    amount: AMOUNT,
    fee: FEE,
    total: TOTAL,
    bankId: 'bank-access',
    bankName: 'Access Bank',
    accountNumber: '0123456789',
    accountName: 'OKAFOR CHINEDU EMEKA',
    status: WithdrawalStatus.PENDING,
    attempts: 1,
    ...overrides,
  });

  return {
    service,
    wallet,
    walletRepo,
    withdrawal,
    ledger,
    journals,
    adapter,
    kyc,
    onboarding,
    notification,
    smsAlerts,
    item,
    claim: (doc: any) => (claimed = doc),
    user: { _id: userId } as any,
  };
}

const lines = (journal: any) => journal.lines.map((row: any) => [String(row.walletId), row.direction, row.amount]);

const request = { bankId: 'bank-access', accountNumber: '0123456789', amount: 50_000 };

describe('WithdrawalService', () => {
  describe('starting a withdrawal', () => {
    it('checks the PIN, holds amount + bank charge in the ledger and locks it', async () => {
      const t = setup();
      jest.spyOn(t.service, 'process').mockResolvedValue();

      const result = await t.service.create(t.user, { ...request, pin: '123456' });

      expect(t.onboarding.verifyPin).toHaveBeenCalledWith(t.user._id, '123456');
      expect(t.withdrawal.create).toHaveBeenCalledWith(
        expect.objectContaining({ amount: AMOUNT, fee: FEE, total: TOTAL, inProgress: true }),
      );

      const hold = t.journals[0];
      expect(hold.journalId).toMatch(/-HOLD$/);
      expect(hold.lines).toEqual([
        expect.objectContaining({ walletId: t.wallet._id, direction: EntryDirection.DEBIT, amount: AMOUNT }),
        expect.objectContaining({
          walletId: t.wallet._id,
          direction: EntryDirection.DEBIT,
          amount: FEE,
          type: EntryType.BANK_FEE,
        }),
        expect.objectContaining({
          walletId: SYSTEM[SystemWalletCode.PAYOUTS],
          direction: EntryDirection.CREDIT,
          amount: TOTAL,
        }),
      ]);
      expect(t.walletRepo.updateOne).toHaveBeenCalledWith({ _id: t.wallet._id }, { $inc: { lockedBalance: TOTAL } });
      expect(result.data).toMatchObject({ amount: 50_000, fee: 53.75, total: 50_053.75, accountNumber: '****6789' });
    });

    it('with SMS alerts on: the check shows the SMS fee and the debit alert is queued to wait for the bank', async () => {
      const t = setup();
      t.smsAlerts.feeFor.mockReturnValue(600);
      jest.spyOn(t.service, 'process').mockResolvedValue();

      const check = await t.service.check(t.user, request);
      expect(check.data).toMatchObject({ fee: 53.75, smsAlertFee: 6, total: 50_059.75 });

      await t.service.create(t.user, { ...request, pin: '123456' });

      expect(t.smsAlerts.queue).toHaveBeenCalledWith({
        key: `${t.withdrawal.create.mock.calls[0][0].reference}-DEBIT`,
        wallet: t.wallet,
        kind: SmsAlertKind.DEBIT,
        amount: TOTAL,
        label: 'Withdrawal to Access Bank ****6789',
        waiting: true,
      });
    });

    it('with SMS alerts on: refuses when the balance only covers amount + bank charge', async () => {
      const t = setup({ availableBalance: TOTAL });
      t.smsAlerts.feeFor.mockReturnValue(600);

      const error = await errorOf(t.service.create(t.user, { ...request, pin: '123456' }));

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe('Insufficient balance. You need ₦50,059.75 including the bank charge and SMS alert.');
      expect(t.withdrawal.create).not.toHaveBeenCalled();
    });

    it('refuses an account that is not in their own name', async () => {
      const t = setup();
      t.adapter.checkBankAccount.mockResolvedValue({ accountName: 'EMEKA OBI', fee: FEE });

      const error = await errorOf(t.service.create(t.user, { ...request, pin: '123456' }));

      expect(bodyOf(error)).toMatchObject({ code: 'ACCOUNT_NAME_MISMATCH' });
      expect(t.withdrawal.create).not.toHaveBeenCalled();
    });

    it('refuses when amount + bank charge is more than the balance', async () => {
      const t = setup({ availableBalance: AMOUNT });

      const error = await errorOf(t.service.create(t.user, { ...request, pin: '123456' }));

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toContain('₦50,053.75');
    });

    it('only one withdrawal at a time', async () => {
      const t = setup();
      t.withdrawal.count.mockResolvedValue(1);

      await expect(t.service.create(t.user, { ...request, pin: '123456' })).rejects.toBeInstanceOf(ConflictException);
      expect(t.onboarding.verifyPin).not.toHaveBeenCalled();
    });

    it('refuses while withdrawals are paused after a reconciliation mismatch', async () => {
      const t = setup({ withdrawalsPaused: true });

      const error = await errorOf(t.service.create(t.user, { ...request, pin: '123456' }));

      expect(bodyOf(error)).toMatchObject({ code: 'WITHDRAWALS_PAUSED' });
    });

    it('stays pending if the hold failed for any other reason', async () => {
      const t = setup();
      t.ledger.post.mockRejectedValueOnce(new Error('db down'));

      await expect(t.service.create(t.user, { ...request, pin: '123456' })).rejects.toThrow('db down');
      expect(t.withdrawal.updateOne).not.toHaveBeenCalled();
    });

    it('closes the withdrawal if the ledger says there is not enough money', async () => {
      const t = setup();
      t.ledger.post.mockRejectedValueOnce(new InsufficientFundsException());

      await expect(t.service.create(t.user, { ...request, pin: '123456' })).rejects.toBeInstanceOf(BadRequestException);
      expect(t.withdrawal.updateOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ $set: expect.objectContaining({ status: WithdrawalStatus.REVERSED }) }),
      );
    });
  });

  describe('processing', () => {
    it('charges the paga account, unlocks, then sends to the bank with our reference', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date() }));

      await t.service.process(id());

      expect(t.adapter.charge).toHaveBeenCalledWith(
        expect.objectContaining({ referenceNumber: 'WD-1-CHARGE', accountReference: 'ONCRE-MER-00007', amount: TOTAL }),
      );
      expect(t.walletRepo.updateOne).toHaveBeenCalledWith(
        { _id: t.wallet._id },
        { $inc: { lockedBalance: -TOTAL }, $set: { reconcileDue: true } },
      );
      expect(t.adapter.payout).toHaveBeenCalledWith(
        expect.objectContaining({
          referenceNumber: 'WD-1',
          amount: AMOUNT,
          bankId: 'bank-access',
          accountNumber: '0123456789',
          callbackUrl: 'https://api.test/api/v1/webhooks/paga/payout',
        }),
      );
      expect(t.withdrawal.updateOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ $set: expect.objectContaining({ status: WithdrawalStatus.PROCESSING }) }),
      );
    });

    it('a retry skips the charge that already went through', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date(), chargedAt: new Date(), unlockedAt: new Date() }));

      await t.service.process(id());

      expect(t.adapter.charge).not.toHaveBeenCalled();
      expect(t.adapter.payout).toHaveBeenCalled();
    });

    it('unknown payout result: asks paga for the status before anything else', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date(), chargedAt: new Date(), unlockedAt: new Date() }));
      t.adapter.payout.mockResolvedValue({ status: PayoutStatus.UNKNOWN, failureReason: 'code 105' });
      t.adapter.getPayoutStatus.mockResolvedValue({ status: PayoutStatus.COMPLETED, providerReference: 'RP658' });

      await t.service.process(id());

      expect(t.adapter.getPayoutStatus).toHaveBeenCalledWith('WD-1');
      expect(t.journals.map((journal) => journal.journalId)).toEqual(['WD-1-PAID']);
    });

    it('bank refuses: refunds the paga account and gives the money back in the ledger', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date(), chargedAt: new Date(), unlockedAt: new Date() }));
      t.adapter.payout.mockResolvedValue({ status: PayoutStatus.FAILED, failureReason: 'Invalid account' });

      await t.service.process(id());

      expect(t.adapter.topUp).toHaveBeenCalledWith(
        expect.objectContaining({ referenceNumber: 'WD-1-REFUND', amount: TOTAL }),
      );
      const reverse = t.journals.find((journal) => journal.journalId === 'WD-1-REVERSE');
      expect(reverse.type).toBe(EntryType.WITHDRAWAL_REVERSAL);
      expect(reverse.lines).toEqual([
        expect.objectContaining({ walletId: SYSTEM[SystemWalletCode.PAYOUTS], direction: EntryDirection.DEBIT }),
        expect.objectContaining({ walletId: t.wallet._id, direction: EntryDirection.CREDIT, amount: TOTAL }),
      ]);
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: NotificationType.WITHDRAWAL_FAILED }),
      );
    });

    it('reversed: the debit alert is cancelled (fee back) and the money back gets a credit alert', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date(), chargedAt: new Date(), unlockedAt: new Date() }));
      t.adapter.payout.mockResolvedValue({ status: PayoutStatus.FAILED, failureReason: 'Invalid account' });

      await t.service.process(id());

      expect(t.smsAlerts.cancel).toHaveBeenCalledWith('WD-1-DEBIT');
      expect(t.smsAlerts.queue).toHaveBeenCalledWith({
        key: 'WD-1-REVERSAL',
        wallet: t.wallet,
        kind: SmsAlertKind.CREDIT,
        amount: TOTAL,
        label: 'Withdrawal reversed',
      });
      expect(t.smsAlerts.release).not.toHaveBeenCalled();
    });

    it('paga refuses the charge: nothing left the account, just unlock and give it back', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date() }));
      t.adapter.charge.mockResolvedValue({ ok: false, duplicate: false, failureReason: 'insufficient funds' });

      await t.service.process(id());

      expect(t.adapter.topUp).not.toHaveBeenCalled();
      expect(t.adapter.payout).not.toHaveBeenCalled();
      expect(t.journals.map((journal) => journal.journalId)).toEqual(['WD-1-REVERSE']);
      expect(t.walletRepo.updateOne).toHaveBeenCalledWith(
        { _id: t.wallet._id },
        { $inc: { lockedBalance: -TOTAL }, $set: { reconcileDue: true } },
      );
    });

    it('a reversal that started earlier is finished, the payout is never sent again', async () => {
      const t = setup();
      t.claim(
        t.item({
          heldAt: new Date(),
          lockedAt: new Date(),
          chargedAt: new Date(),
          unlockedAt: new Date(),
          reverseRequestedAt: new Date(),
          failureReason: 'Invalid account',
        }),
      );

      await t.service.process(id());

      expect(t.adapter.payout).not.toHaveBeenCalled();
      expect(t.adapter.topUp).toHaveBeenCalled();
    });

    const charged = { heldAt: new Date(), lockedAt: new Date(), chargedAt: new Date(), unlockedAt: new Date() };

    it('retry after a send: checks the status first and does not send again if paga has it', async () => {
      const t = setup();
      t.claim(t.item({ ...charged, sendStartedAt: new Date() }));

      await t.service.process(id());

      expect(t.adapter.getPayoutStatus).toHaveBeenCalledWith('WD-1');
      expect(t.adapter.payout).not.toHaveBeenCalled();
    });

    it('a refused resend is not refunded, the first send may have gone through', async () => {
      const t = setup();
      t.claim(t.item({ ...charged, sendStartedAt: new Date() }));
      t.adapter.getPayoutStatus.mockResolvedValue({ status: PayoutStatus.NOT_FOUND });
      t.adapter.payout.mockResolvedValue({ status: PayoutStatus.FAILED, failureReason: 'validation' });

      await t.service.process(id());

      expect(t.adapter.topUp).not.toHaveBeenCalled();
      expect(t.journals).toEqual([]);
    });

    it('an unclear charge reply is retried, not reversed', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date() }));
      t.adapter.charge.mockResolvedValue({ ok: false, duplicate: false, uncertain: true });

      await t.service.process(id());

      expect(t.journals).toEqual([]);
      expect(t.adapter.payout).not.toHaveBeenCalled();
    });

    it('stopped right after the charge: the retry still unlocks', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date(), chargedAt: new Date() }));

      await t.service.process(id());

      expect(t.walletRepo.updateOne).toHaveBeenCalledWith(
        { _id: t.wallet._id },
        { $inc: { lockedBalance: -TOTAL }, $set: { reconcileDue: true } },
      );
    });

    it('after 10 failed tries the money stays held and staff are flagged', async () => {
      const t = setup();
      t.claim(t.item({ heldAt: new Date(), lockedAt: new Date(), attempts: 10 }));
      t.adapter.charge.mockRejectedValue(new Error('timeout'));

      await t.service.process(id());

      expect(t.withdrawal.updateOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ $set: expect.objectContaining({ status: WithdrawalStatus.NEEDS_REVIEW }) }),
      );
      expect(t.adapter.topUp).not.toHaveBeenCalled();
    });

    it('does nothing when another server claimed it', async () => {
      const t = setup();
      t.claim(null);

      await t.service.process(id());

      expect(t.adapter.charge).not.toHaveBeenCalled();
    });
  });

  describe('webhook', () => {
    it('rejects a bad signature', async () => {
      const t = setup();
      t.adapter.parsePayoutWebhook.mockReturnValue(null);

      await expect(t.service.handleWebhook({}, {})).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('success: money leaves the payouts wallet and the merchant is told', async () => {
      const t = setup();
      t.withdrawal.findOne.mockResolvedValue(t.item({ status: WithdrawalStatus.PROCESSING, heldAt: new Date() }));
      t.adapter.parsePayoutWebhook.mockReturnValue({
        referenceNumber: 'WD-1',
        status: PayoutStatus.COMPLETED,
        providerReference: 'RP658',
        fee: 5750,
      });

      await t.service.handleWebhook({}, {});

      const paid = t.journals.find((journal) => journal.journalId === 'WD-1-PAID');
      expect(paid.lines).toEqual([
        expect.objectContaining({ walletId: SYSTEM[SystemWalletCode.PAYOUTS], direction: EntryDirection.DEBIT }),
        expect.objectContaining({ walletId: SYSTEM[SystemWalletCode.EXTERNAL], direction: EntryDirection.CREDIT }),
      ]);
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: NotificationType.WITHDRAWAL_COMPLETED }),
      );
      expect(t.smsAlerts.release).toHaveBeenCalledWith('WD-1-DEBIT');
    });

    it('paid after we started refunding: goes to staff, not recorded as both', async () => {
      const t = setup();
      t.withdrawal.findOne.mockResolvedValue(
        t.item({ status: WithdrawalStatus.PROCESSING, reverseRequestedAt: new Date() }),
      );
      t.adapter.parsePayoutWebhook.mockReturnValue({ referenceNumber: 'WD-1', status: PayoutStatus.COMPLETED });

      await t.service.handleWebhook({}, {});

      expect(t.journals).toEqual([]);
      expect(t.withdrawal.updateOne.mock.calls[0][1].$set.status).toBe(WithdrawalStatus.NEEDS_REVIEW);
    });

    it('ignores a webhook for a withdrawal that is already finished', async () => {
      const t = setup();
      t.withdrawal.findOne.mockResolvedValue(t.item({ status: WithdrawalStatus.COMPLETED }));
      t.adapter.parsePayoutWebhook.mockReturnValue({ referenceNumber: 'WD-1', status: PayoutStatus.FAILED });

      await t.service.handleWebhook({}, {});

      expect(t.journals).toEqual([]);
      expect(t.adapter.topUp).not.toHaveBeenCalled();
    });
  });

  describe('staff review', () => {
    const staffId = id();
    const charged = { heldAt: new Date(), lockedAt: new Date(), chargedAt: new Date(), unlockedAt: new Date() };
    const sent = { ...charged, sendStartedAt: new Date() };
    const paid = { outcome: ReviewOutcome.PAID, note: 'paga support confirmed' };
    const failed = { outcome: ReviewOutcome.FAILED, note: 'paga support confirmed' };

    function inReview(overrides: Record<string, unknown> = {}) {
      const t = setup();
      const doc = t.item({ status: WithdrawalStatus.NEEDS_REVIEW, ...overrides });
      t.withdrawal.findOne.mockResolvedValue(doc);
      t.claim(doc);

      return t;
    }
    const journalIds = (t: ReturnType<typeof setup>) => t.journals.map((journal) => journal.journalId);

    it('paid: closes it, tells the merchant and saves who decided', async () => {
      const t = inReview(sent);

      await t.service.resolve('WD-1', staffId, paid);

      expect(journalIds(t)).toEqual(['WD-1-PAID']);
      expect(t.adapter.topUp).not.toHaveBeenCalled();
      expect(t.adapter.charge).not.toHaveBeenCalled();
      expect((t.withdrawal.withdrawalModel.findOneAndUpdate as jest.Mock).mock.calls[0][1].$set).toMatchObject({
        reviewOutcome: ReviewOutcome.PAID,
        reviewNote: paid.note,
        reviewedBy: staffId,
      });
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: NotificationType.WITHDRAWAL_COMPLETED }),
      );
    });

    it('failed: refunds paga, gives the money back, and the staff note is not the reason shown', async () => {
      const t = inReview(sent);

      await t.service.resolve('WD-1', staffId, failed);

      expect(t.adapter.topUp).toHaveBeenCalledWith(expect.objectContaining({ referenceNumber: 'WD-1-REFUND' }));
      expect(journalIds(t)).toEqual(['WD-1-REVERSE']);
      const reasons = t.withdrawal.updateOne.mock.calls.map((call: any) => call[1].$set?.failureReason).filter(Boolean);
      expect(reasons).not.toContain(failed.note);
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: NotificationType.WITHDRAWAL_FAILED }),
      );
    });

    it('refuses an outcome that paga contradicts', async () => {
      const t = inReview(sent);

      t.adapter.getPayoutStatus.mockResolvedValue({ status: PayoutStatus.COMPLETED });
      await expect(t.service.resolve('WD-1', staffId, failed)).rejects.toBeInstanceOf(ConflictException);

      t.adapter.getPayoutStatus.mockResolvedValue({ status: PayoutStatus.FAILED });
      await expect(t.service.resolve('WD-1', staffId, paid)).rejects.toBeInstanceOf(ConflictException);

      expect(t.journals).toEqual([]);
      expect(t.adapter.topUp).not.toHaveBeenCalled();
    });

    it('cannot be marked paid if it was never sent', async () => {
      const t = inReview(charged);

      await expect(t.service.resolve('WD-1', staffId, paid)).rejects.toBeInstanceOf(ConflictException);
      expect(t.journals).toEqual([]);
    });

    it('only works on a withdrawal in review, and only once', async () => {
      const t = inReview({ ...sent, status: WithdrawalStatus.COMPLETED });
      await expect(t.service.resolve('WD-1', staffId, failed)).rejects.toBeInstanceOf(ConflictException);

      const other = inReview(sent);
      other.claim(null);
      await expect(other.service.resolve('WD-1', staffId, failed)).rejects.toBeInstanceOf(ConflictException);
      expect(other.adapter.topUp).not.toHaveBeenCalled();
    });

    it('failed with an unclear charge: repeats the charge reference, then refunds it', async () => {
      const t = inReview({ heldAt: new Date(), lockedAt: new Date() });
      t.adapter.charge.mockResolvedValue({ ok: true, duplicate: true });

      await t.service.resolve('WD-1', staffId, failed);

      expect(t.adapter.charge).toHaveBeenCalledWith(expect.objectContaining({ referenceNumber: 'WD-1-CHARGE' }));
      expect(t.adapter.topUp).toHaveBeenCalled();
      expect(journalIds(t)).toEqual(['WD-1-REVERSE']);
      // unlocked once, not twice
      expect(t.walletRepo.updateOne).toHaveBeenCalledTimes(1);
    });

    it('failed when nothing was ever held: just closes it', async () => {
      const t = inReview();

      await t.service.resolve('WD-1', staffId, failed);

      expect(t.adapter.charge).not.toHaveBeenCalled();
      expect(t.adapter.topUp).not.toHaveBeenCalled();
      expect(t.journals).toEqual([]);
    });

    it('paid after a refund had started: takes the refund back first', async () => {
      const t = inReview({ ...sent, reverseRequestedAt: new Date(), refundedAt: new Date() });

      await t.service.resolve('WD-1', staffId, paid);

      expect(t.adapter.topUp).not.toHaveBeenCalled();
      expect(t.adapter.charge).toHaveBeenCalledWith(expect.objectContaining({ referenceNumber: 'WD-1-RECHARGE' }));
      expect(journalIds(t)).toEqual(['WD-1-PAID']);
    });

    it('refund refused: stays in review so they can try again', async () => {
      const t = inReview(sent);
      t.adapter.topUp.mockResolvedValue({ ok: false, duplicate: false, failureReason: 'low balance' });

      const error = await errorOf(t.service.resolve('WD-1', staffId, failed));

      expect(error.message).toContain('low balance');
      expect(t.journals).toEqual([]);
      const statuses = t.withdrawal.updateOne.mock.calls.map((call: any) => call[1].$set?.status).filter(Boolean);
      expect(statuses).toEqual([]);
      expect(t.withdrawal.updateOne).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ $unset: { claimedUntil: 1 } }),
      );
    });

    it('a late webhook does not undo what staff decided', async () => {
      const t = inReview({ ...sent, reviewOutcome: ReviewOutcome.PAID });
      t.adapter.parsePayoutWebhook.mockReturnValue({ referenceNumber: 'WD-1', status: PayoutStatus.FAILED });

      await t.service.handleWebhook({}, {});

      expect(t.adapter.topUp).not.toHaveBeenCalled();
      expect(t.journals).toEqual([]);
    });

    it('bank pays after the money went back: flagged for staff instead of just logged', async () => {
      const t = setup();
      t.withdrawal.findOne.mockResolvedValue(
        t.item({ ...sent, status: WithdrawalStatus.REVERSED, reverseRequestedAt: new Date(), refundedAt: new Date() }),
      );
      t.adapter.parsePayoutWebhook.mockReturnValue({ referenceNumber: 'WD-1', status: PayoutStatus.COMPLETED });

      await t.service.handleWebhook({}, {});

      expect(t.withdrawal.updateOne).toHaveBeenCalledWith(
        { _id: expect.anything(), status: WithdrawalStatus.REVERSED },
        expect.objectContaining({
          $set: expect.objectContaining({ status: WithdrawalStatus.NEEDS_REVIEW, paidAfterReversal: true }),
        }),
      );
      expect(t.journals).toEqual([]);
    });

    it('paid after the refund, staff confirm paid: the refund is taken back, then it closes as paid', async () => {
      const t = inReview({ ...sent, reverseRequestedAt: new Date(), refundedAt: new Date(), paidAfterReversal: true });
      t.journals.push({ journalId: 'WD-1-REVERSE', lines: [] });

      await t.service.resolve('WD-1', staffId, paid);

      expect(journalIds(t)).toEqual(['WD-1-REVERSE', 'WD-1-RECOVER', 'WD-1-PAID']);
      expect(lines(t.journals[1])).toEqual([
        [String(t.wallet._id), EntryDirection.DEBIT, TOTAL],
        [String(SYSTEM[SystemWalletCode.PAYOUTS]), EntryDirection.CREDIT, TOTAL],
      ]);
      expect(t.adapter.charge).toHaveBeenCalledWith(
        expect.objectContaining({ referenceNumber: 'WD-1-RECOVER', amount: TOTAL }),
      );
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ body: expect.stringContaining('reached your bank after all') }),
      );
    });

    it('paid after the refund but the merchant spent it: stays in review with a clear reason', async () => {
      const t = inReview({ ...sent, reverseRequestedAt: new Date(), refundedAt: new Date(), paidAfterReversal: true });
      t.journals.push({ journalId: 'WD-1-REVERSE', lines: [] });
      t.ledger.post.mockRejectedValueOnce(new InsufficientFundsException());

      const error = await errorOf(t.service.resolve('WD-1', staffId, paid));

      expect(error.message).toContain('recover it from them directly');
      expect(t.adapter.charge).not.toHaveBeenCalled();
    });
  });
});
