import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { LedgerJournal, LedgerJournalDocument } from '../model/ledger-journal.model';

export class LedgerJournalRepository extends BaseRepository<LedgerJournalDocument> {
  constructor(@InjectModel(LedgerJournal.name) readonly ledgerJournalModel: Model<LedgerJournalDocument>) {
    super(ledgerJournalModel);
  }
}
