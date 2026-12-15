import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { Reconciliation, ReconciliationDocument } from '../model/reconciliation.model';

export class ReconciliationRepository extends BaseRepository<ReconciliationDocument> {
  constructor(@InjectModel(Reconciliation.name) readonly reconciliationModel: Model<ReconciliationDocument>) {
    super(reconciliationModel);
  }
}
