import { Readable } from 'stream';

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ObjectId } from 'mongodb';
import PDFDocument from 'pdfkit';

import { MerchantRepository } from '@on/app/merchant/repository/merchant.repository';

import { StatementQueryDto } from './dto/wallet.dto';
import {
  csvCell,
  entryFilter,
  lagosDate,
  lagosDateTime,
  lagosDayStart,
  MAX_PDF_ROWS,
  MAX_STATEMENT_DAYS,
  money,
  rangeDays,
  typeLabel,
} from './helpers/statement';
import { WalletEntryDocument } from './model/wallet-entry.model';
import { WalletDocument } from './model/wallet.model';
import { WalletEntryRepository } from './repository/wallet-entry.repository';
import { WalletRepository } from './repository/wallet.repository';
import { EntryDirection, WalletKind } from './types/wallet.interface';

export interface IStatementFile {
  filename: string;
  contentType: string;
  body: Buffer | Readable;
}

interface IStatementSummary {
  wallet: WalletDocument;
  businessName?: string;
  from: string;
  to: string;
  opening: number;
  closing: number;
  moneyIn: number;
  moneyOut: number;
  count: number;
  filter: Record<string, any>;
  filtered: boolean;
}

// a4 in points, 40pt margins
const PAGE = { width: 595.28, height: 841.89, margin: 40 };
const COLUMNS = [
  { title: 'Date', width: 88, align: 'left' as const },
  { title: 'Description', width: 213, align: 'left' as const },
  { title: 'Money in', width: 70, align: 'right' as const },
  { title: 'Money out', width: 70, align: 'right' as const },
  { title: 'Balance', width: 74, align: 'right' as const },
];
const COBALT = '#1240e0';
const MUTED = '#5a6378';

/**
 * Wallet statement as pdf or csv for a date range (max a year).
 * Opening and closing balances always come from the full history, the type/direction/case
 * filters only change which lines and totals show.
 */
@Injectable()
export class StatementService {
  constructor(
    private readonly wallet: WalletRepository,
    private readonly entry: WalletEntryRepository,
    private readonly merchant: MerchantRepository,
  ) {}

  async build(userId: ObjectId, query: StatementQueryDto): Promise<IStatementFile> {
    const days = rangeDays(query.from, query.to);
    if (days < 1) throw new BadRequestException('The start date must be on or before the end date.');
    if (days > MAX_STATEMENT_DAYS) throw new BadRequestException('A statement can cover at most one year.');

    const summary = await this.summarise(userId, query);
    const name = `oncre-statement-${query.from}-to-${query.to}`;

    if ((query.format ?? 'pdf') === 'csv') {
      return { filename: `${name}.csv`, contentType: 'text/csv; charset=utf-8', body: this.csv(summary) };
    }

    if (summary.count > MAX_PDF_ROWS) {
      throw new BadRequestException(
        `This period has ${summary.count} transactions, too many for a PDF. Pick a shorter period or download the CSV.`,
      );
    }

    return { filename: `${name}.pdf`, contentType: 'application/pdf', body: await this.pdf(summary) };
  }

  private async summarise(userId: ObjectId, query: StatementQueryDto): Promise<IStatementSummary> {
    const wallet = await this.wallet.findOne({ kind: WalletKind.MERCHANT, userId });
    if (!wallet) throw new NotFoundException('Wallet not found.');

    const start = lagosDayStart(query.from);
    const filter = entryFilter(wallet._id, query);
    const end = filter.createdAt.$lt as Date;
    const model = this.entry.walletEntryModel;

    // balance is whatever the last entry before each point left it at.
    // _id breaks ties, entries written in the same millisecond still come out in order
    const [beforeStart, beforeEnd, totals, count, merchant] = await Promise.all([
      model
        .findOne({ walletId: wallet._id, createdAt: { $lt: start } })
        .sort({ createdAt: -1, _id: -1 })
        .lean()
        .exec(),
      model
        .findOne({ walletId: wallet._id, createdAt: { $lt: end } })
        .sort({ createdAt: -1, _id: -1 })
        .lean()
        .exec(),
      model.aggregate<{ _id: EntryDirection; total: number }>([
        { $match: filter },
        { $group: { _id: '$direction', total: { $sum: '$amount' } } },
      ]),
      model.countDocuments(filter),
      wallet.merchantId ? this.merchant.findById(wallet.merchantId) : null,
    ]);

    const opening = beforeStart?.balanceAfter ?? 0;
    const totalFor = (direction: EntryDirection) => totals.find((row) => row._id === direction)?.total ?? 0;

    return {
      wallet,
      businessName: (merchant as any)?.storeName ?? (merchant as any)?.name,
      from: query.from,
      to: query.to,
      opening,
      closing: beforeEnd?.balanceAfter ?? opening,
      moneyIn: totalFor(EntryDirection.CREDIT),
      moneyOut: totalFor(EntryDirection.DEBIT),
      count,
      filter,
      filtered: Boolean(query.type || query.direction || query.caseId),
    };
  }

  // oldest first, read in a stream so a big statement doesn't sit in memory
  private entries(filter: Record<string, any>): AsyncIterable<WalletEntryDocument> {
    return this.entry.walletEntryModel.find(filter).sort({ createdAt: 1, _id: 1 }).lean().cursor() as any;
  }

  private csv(summary: IStatementSummary): Readable {
    const { wallet } = summary;
    const naira = (kobo: number) => (kobo / 100).toFixed(2);
    const header = [
      ['OnCRE wallet statement'],
      ['Account name', wallet.accountName],
      ['Account number', wallet.accountNumber],
      ['Bank', wallet.bankName],
      ['Business', summary.businessName],
      ['Period', `${lagosDate(lagosDayStart(summary.from))} to ${lagosDate(lagosDayStart(summary.to))}`],
      ['Opening balance (NGN)', naira(summary.opening)],
      ['Money in (NGN)', naira(summary.moneyIn)],
      ['Money out (NGN)', naira(summary.moneyOut)],
      ['Closing balance (NGN)', naira(summary.closing)],
      ...(summary.filtered
        ? [['Note', 'Filtered statement: lines and totals only include the selected transactions']]
        : []),
      [],
      ['Date', 'Type', 'Description', 'Money in (NGN)', 'Money out (NGN)', 'Balance (NGN)', 'Reference'],
    ];
    const entries = this.entries(summary.filter);

    async function* rows() {
      // BOM so excel reads the file as utf-8
      yield '﻿';
      for (const line of header) yield `${line.map(csvCell).join(',')}\n`;
      for await (const entry of entries) {
        const isCredit = entry.direction === EntryDirection.CREDIT;
        yield `${[
          lagosDateTime((entry as any).createdAt),
          typeLabel(entry.type),
          entry.narration,
          isCredit ? naira(entry.amount) : '',
          isCredit ? '' : naira(entry.amount),
          naira(entry.balanceAfter),
          entry.journalId,
        ]
          .map(csvCell)
          .join(',')}\n`;
      }
    }

    return Readable.from(rows());
  }

  private async pdf(summary: IStatementSummary): Promise<Buffer> {
    const doc = new PDFDocument({
      size: 'A4',
      margin: PAGE.margin,
      bufferPages: true,
      info: { Title: 'OnCRE wallet statement' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const left = PAGE.margin;
    const right = PAGE.width - PAGE.margin;
    const { wallet } = summary;

    // title strip
    doc.rect(0, 0, PAGE.width, 64).fill(COBALT);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(18).text('OnCRE', left, 22);
    doc
      .font('Helvetica')
      .fontSize(11)
      .text('Wallet statement', left, 28, { width: right - left, align: 'right' });

    // account details
    let y = 84;
    const detail = (label: string, value?: string) => {
      doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(label, left, y);
      doc
        .fillColor('#000000')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text(value || '-', left + 110, y);
      y += 16;
    };
    detail('Account name', wallet.accountName);
    detail('Account number', wallet.accountNumber);
    detail('Bank', wallet.bankName);
    detail('Business', summary.businessName);
    detail('Period', `${lagosDate(lagosDayStart(summary.from))} to ${lagosDate(lagosDayStart(summary.to))}`);
    detail('Generated', lagosDateTime(new Date()));

    // summary boxes
    y += 10;
    const boxes = [
      ['Opening balance', summary.opening],
      ['Money in', summary.moneyIn],
      ['Money out', summary.moneyOut],
      ['Closing balance', summary.closing],
    ] as const;
    const boxWidth = (right - left - 3 * 8) / 4;
    boxes.forEach(([label, value], index) => {
      const x = left + index * (boxWidth + 8);
      doc.rect(x, y, boxWidth, 46).fill('#eef2ff');
      doc
        .fillColor(MUTED)
        .font('Helvetica')
        .fontSize(8)
        .text(label, x + 8, y + 8, { width: boxWidth - 16 });
      doc
        .fillColor('#000000')
        .font('Helvetica-Bold')
        .fontSize(11)
        .text(`NGN ${money(value)}`, x + 8, y + 22, { width: boxWidth - 16 });
    });
    y += 58;
    doc.fillColor(MUTED).font('Helvetica').fontSize(8);
    doc.text(
      summary.filtered
        ? 'Filtered statement: the lines and money in/out only include the selected transactions. Balances are for the whole account.'
        : 'All amounts are in Naira (NGN).',
      left,
      y,
    );
    y += 18;

    const tableHeader = () => {
      doc.rect(left, y, right - left, 20).fill(COBALT);
      let x = left;
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9);
      for (const column of COLUMNS) {
        doc.text(column.title, x + 4, y + 6, { width: column.width - 8, align: column.align });
        x += column.width;
      }
      y += 20;
    };
    tableHeader();

    let shaded = false;
    let rows = 0;
    doc.font('Helvetica').fontSize(9);
    for await (const entry of this.entries(summary.filter)) {
      const isCredit = entry.direction === EntryDirection.CREDIT;
      const label = typeLabel(entry.type);
      // skip the type line when it just repeats the description
      const description = entry.narration === label ? label : `${entry.narration}\n${label}`;
      const height = Math.max(doc.heightOfString(description, { width: COLUMNS[1].width - 8 }), 11) + 10;

      if (y + height > PAGE.height - 50) {
        doc.addPage();
        y = PAGE.margin;
        tableHeader();
        doc.font('Helvetica').fontSize(9);
      }

      if (shaded) doc.rect(left, y, right - left, height).fill('#f6f8ff');
      shaded = !shaded;

      const cells = [
        lagosDateTime((entry as any).createdAt),
        description,
        isCredit ? money(entry.amount) : '',
        isCredit ? '' : money(entry.amount),
        money(entry.balanceAfter),
      ];
      let x = left;
      cells.forEach((cell, index) => {
        doc.fillColor(index === 2 && cell ? '#0f7a3d' : index === 3 && cell ? '#b3261e' : '#000000');
        doc.text(cell, x + 4, y + 5, { width: COLUMNS[index].width - 8, align: COLUMNS[index].align });
        x += COLUMNS[index].width;
      });
      y += height;
      rows += 1;
    }

    if (!rows) {
      doc
        .fillColor(MUTED)
        .fontSize(10)
        .text('No transactions in this period.', left, y + 12);
    }

    // page numbers
    const range = doc.bufferedPageRange();
    for (let index = 0; index < range.count; index++) {
      doc.switchToPage(range.start + index);
      // footer sits below the bottom margin, drop it or pdfkit starts a new page
      doc.page.margins.bottom = 0;
      doc
        .fillColor(MUTED)
        .font('Helvetica')
        .fontSize(8)
        .text(`Page ${index + 1} of ${range.count}`, left, PAGE.height - 30, {
          width: right - left,
          align: 'center',
          lineBreak: false,
        });
    }

    doc.end();
    return await done;
  }
}
