import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { WalletEntry, WalletEntryDocument } from '../model/wallet-entry.model';

export class WalletEntryRepository extends BaseRepository<WalletEntryDocument> {
  constructor(@InjectModel(WalletEntry.name) readonly walletEntryModel: Model<WalletEntryDocument>) {
    super(walletEntryModel);
  }
}
