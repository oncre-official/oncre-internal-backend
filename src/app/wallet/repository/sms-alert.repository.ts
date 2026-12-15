import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { SmsAlert, SmsAlertDocument } from '../model/sms-alert.model';

export class SmsAlertRepository extends BaseRepository<SmsAlertDocument> {
  constructor(@InjectModel(SmsAlert.name) readonly smsAlertModel: Model<SmsAlertDocument>) {
    super(smsAlertModel);
  }
}
