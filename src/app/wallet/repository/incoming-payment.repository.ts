import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { IncomingPayment, IncomingPaymentDocument } from '../model/incoming-payment.model';

export class IncomingPaymentRepository extends BaseRepository<IncomingPaymentDocument> {
  constructor(@InjectModel(IncomingPayment.name) readonly incomingPaymentModel: Model<IncomingPaymentDocument>) {
    super(incomingPaymentModel);
  }
}
