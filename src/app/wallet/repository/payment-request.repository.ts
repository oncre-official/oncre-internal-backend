import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { PaymentRequest, PaymentRequestDocument } from '../model/payment-request.model';

export class PaymentRequestRepository extends BaseRepository<PaymentRequestDocument> {
  constructor(@InjectModel(PaymentRequest.name) readonly paymentRequestModel: Model<PaymentRequestDocument>) {
    super(paymentRequestModel);
  }
}
