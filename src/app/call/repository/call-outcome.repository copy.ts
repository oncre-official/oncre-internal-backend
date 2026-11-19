import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { CallOutcome, CallOutcomeDocument } from '../model/call-outcome.model';

export class CallOutcomeRepository extends BaseRepository<CallOutcomeDocument> {
  constructor(@InjectModel(CallOutcome.name) private callOutcomeModel: Model<CallOutcomeDocument>) {
    super(callOutcomeModel);
  }
}
