import { Readable } from 'stream';

import { id, mockRepo } from '@on/test-utils/mocks';

import { StatementService } from './statement.service';
import { EntryDirection, EntryType, WalletKind } from './types/wallet.interface';

const walletId = id();
const userId = id();

// entries as they'd be in the ledger, oldest first
function ledger() {
  const at = (day: string) => new Date(`${day}T10:00:00+01:00`);
  // _ids made in order, like the real ledger. J1 and J2 share a timestamp on purpose
  const rows = [
    {
      journalId: 'J0',
      line: 1,
      type: EntryType.TOP_UP,
      direction: EntryDirection.CREDIT,
      amount: 500_000,
      balanceBefore: 0,
      balanceAfter: 500_000,
      narration: 'Wallet funded by CHINEDU OKAFOR',
      createdAt: at('2026-10-20'),
    },
    {
      journalId: 'J1',
      line: 1,
      type: EntryType.CASE_PAYMENT,
      direction: EntryDirection.CREDIT,
      amount: 10_000_000,
      balanceBefore: 500_000,
      balanceAfter: 10_500_000,
      narration: 'Payment received from CHIDI, OKEKE',
      createdAt: at('2026-11-03'),
    },
    {
      journalId: 'J2',
      line: 0,
      type: EntryType.COMMISSION,
      direction: EntryDirection.DEBIT,
      amount: 1_500_000,
      balanceBefore: 10_500_000,
      balanceAfter: 9_000_000,
      narration: 'OnCRE commission (15%)',
      createdAt: at('2026-11-03'),
    },
    {
      journalId: 'J3',
      line: 1,
      type: EntryType.TOP_UP,
      direction: EntryDirection.CREDIT,
      amount: 2_000_000,
      balanceBefore: 9_000_000,
      balanceAfter: 11_000_000,
      narration: 'Wallet funded by EMEKA OBI',
      createdAt: at('2026-12-02'),
    },
  ];
  return rows.map((row) => ({ _id: id(), ...row }));
}

// tiny query runner over the fake ledger, enough for the statement's queries
function matches(entry: any, filter: any): boolean {
  if (filter.createdAt?.$gte && entry.createdAt < filter.createdAt.$gte) return false;
  if (filter.createdAt?.$lt && entry.createdAt >= filter.createdAt.$lt) return false;
  if (filter.type) {
    const types = typeof filter.type === 'string' ? [filter.type] : filter.type.$in;
    if (!types.includes(entry.type)) return false;
  }
  if (filter.direction && entry.direction !== filter.direction) return false;
  return true;
}

function setup(entries = ledger()) {
  const query = (rows: any[]) => {
    const q: any = { rows };
    q.sort = (spec: any) => {
      const sign = spec.createdAt;
      q.rows = [...q.rows].sort(
        (a: any, b: any) => sign * (a.createdAt - b.createdAt) || sign * String(a._id).localeCompare(String(b._id)),
      );
      return q;
    };
    q.lean = () => q;
    q.exec = () => Promise.resolve(q.single ? (q.rows[0] ?? null) : q.rows);
    q.cursor = () => Readable.from(q.rows);
    return q;
  };

  const walletEntryModel = {
    findOne: (filter: any) => Object.assign(query(entries.filter((entry) => matches(entry, filter))), { single: true }),
    find: (filter: any) => query(entries.filter((entry) => matches(entry, filter))),
    countDocuments: (filter: any) => Promise.resolve(entries.filter((entry) => matches(entry, filter)).length),
    aggregate: ([{ $match }]: any[]) => {
      const totals: Record<string, number> = {};
      for (const entry of entries.filter((row) => matches(row, $match))) {
        totals[entry.direction] = (totals[entry.direction] ?? 0) + entry.amount;
      }
      return Promise.resolve(Object.entries(totals).map(([direction, total]) => ({ _id: direction, total })));
    },
  };

  const wallet = mockRepo();
  wallet.findOne.mockResolvedValue({
    _id: walletId,
    kind: WalletKind.MERCHANT,
    merchantId: id(),
    accountName: 'ONCRE/MAMA AMAKA STORES',
    accountNumber: '2040000007',
    bankName: 'Paga',
  });
  const merchant = mockRepo();
  merchant.findById.mockResolvedValue({ storeName: 'Mama Amaka Stores' });

  return new StatementService(wallet, mockRepo({ walletEntryModel } as any), merchant);
}

async function text(body: Buffer | Readable): Promise<string> {
  if (Buffer.isBuffer(body)) return body.toString('latin1');
  let out = '';
  for await (const chunk of body) out += chunk;
  return out;
}

describe('StatementService', () => {
  it('csv: opening and closing balances, totals for the period, lines oldest first', async () => {
    const file = await setup().build(userId, { from: '2026-11-01', to: '2026-11-30', format: 'csv' });
    const csv = await text(file.body);

    expect(file).toMatchObject({
      filename: 'oncre-statement-2026-11-01-to-2026-11-30.csv',
      contentType: 'text/csv; charset=utf-8',
    });
    expect(csv).toContain('Opening balance (NGN),5000.00');
    expect(csv).toContain('Money in (NGN),100000.00');
    expect(csv).toContain('Money out (NGN),15000.00');
    expect(csv).toContain('Closing balance (NGN),90000.00');
    expect(csv).toContain('Account number,2040000007');

    const lines = csv.split('\n').filter((line) => /^\d{2} \w{3} 2026/.test(line.replace(/^"/, '')));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Case payment,"Payment received from CHIDI, OKEKE",100000.00,,105000.00,J1');
    expect(lines[1]).toContain('OnCRE commission,OnCRE commission (15%),,15000.00,90000.00,J2');
    // october and december entries are outside the period
    expect(csv).not.toContain('EMEKA OBI');
  });

  it('csv: filters change the lines and totals but not the balances', async () => {
    const csv = await text(
      (await setup().build(userId, { from: '2026-11-01', to: '2026-11-30', format: 'csv', type: 'commission' })).body,
    );

    expect(csv).toContain('Money in (NGN),0.00');
    expect(csv).toContain('Money out (NGN),15000.00');
    expect(csv).toContain('Opening balance (NGN),5000.00');
    expect(csv).toContain('Closing balance (NGN),90000.00');
    expect(csv).toContain('Filtered statement');
    expect(csv).not.toContain('CHIDI');
  });

  it('empty period: balance carried over from before', async () => {
    const csv = await text((await setup().build(userId, { from: '2026-11-10', to: '2026-11-20', format: 'csv' })).body);

    expect(csv).toContain('Opening balance (NGN),90000.00');
    expect(csv).toContain('Closing balance (NGN),90000.00');
  });

  it('pdf by default, and it is a real pdf', async () => {
    const file = await setup().build(userId, { from: '2026-11-01', to: '2026-11-30' });

    expect(file.contentType).toBe('application/pdf');
    expect(file.filename).toBe('oncre-statement-2026-11-01-to-2026-11-30.pdf');
    const body = file.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(body.length).toBeGreaterThan(1000);
  });

  it('pdf with lots of lines spills onto more pages', async () => {
    const many = Array.from({ length: 120 }, (_, index) => ({
      _id: id(),
      journalId: `J${index}`,
      line: 1,
      type: EntryType.TOP_UP,
      direction: EntryDirection.CREDIT,
      amount: 100,
      balanceBefore: index * 100,
      balanceAfter: (index + 1) * 100,
      narration: 'Wallet funded',
      createdAt: new Date(`2026-11-05T10:${String(index % 60).padStart(2, '0')}:00+01:00`),
    }));

    const body = (await setup(many).build(userId, { from: '2026-11-01', to: '2026-11-30' })).body as Buffer;
    const pages = body.toString('latin1').match(/\/Type \/Page\b/g) ?? [];

    expect(pages.length).toBeGreaterThan(1);
  });

  it('refuses more than a year', async () => {
    await expect(setup().build(userId, { from: '2025-01-01', to: '2026-11-30' })).rejects.toThrow('at most one year');
  });

  it('refuses a start after the end', async () => {
    await expect(setup().build(userId, { from: '2026-11-30', to: '2026-11-01' })).rejects.toThrow('on or before');
  });

  it('no wallet, no statement', async () => {
    const service = setup();
    (service as any).wallet.findOne.mockResolvedValue(null);

    await expect(service.build(userId, { from: '2026-11-01', to: '2026-11-30' })).rejects.toThrow('Wallet not found');
  });
});
