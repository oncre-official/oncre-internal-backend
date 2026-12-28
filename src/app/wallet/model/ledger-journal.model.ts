import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import { EntryType, IJournalLine, ILedgerJournal, JournalStatus } from '../types/wallet.interface';

export type LedgerJournalDocument = HydratedDocument<LedgerJournal>;

// written before any balance moves, so a journal cut off halfway can be finished or undone later
@Schema({ collection: 'ledger_journals', versionKey: false, timestamps: true })
export class LedgerJournal implements ILedgerJournal {
  @Prop({ type: String, required: true, unique: true })
  journalId: string;

  @Prop({ type: String, enum: EntryType, required: true })
  type: EntryType;

  @Prop({ type: String, required: true })
  narration: string;

  @Prop({ type: Array, required: true })
  lines: IJournalLine[];

  @Prop({ type: String, enum: JournalStatus, required: true, default: JournalStatus.PENDING })
  status: JournalStatus;

  @Prop({ type: String })
  error?: string;

  @Prop({ type: Date })
  appliedAt?: Date;

  // wallets no longer carry this journal's marker
  @Prop({ type: Date })
  cleanedAt?: Date;

  // the request posting this journal right now, and until when it holds it
  @Prop({ type: String })
  lockToken?: string;

  @Prop({ type: Date })
  lockedUntil?: Date;
}

export const LedgerJournalSchema = SchemaFactory.createForClass(LedgerJournal);

// the recovery job looks for these
LedgerJournalSchema.index({ status: 1, updatedAt: 1 });
