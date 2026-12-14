import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { Withdrawal, WithdrawalDocument } from '../model/withdrawal.model';

export class WithdrawalRepository extends BaseRepository<WithdrawalDocument> {
  constructor(@InjectModel(Withdrawal.name) readonly withdrawalModel: Model<WithdrawalDocument>) {
    super(withdrawalModel);
  }
}
