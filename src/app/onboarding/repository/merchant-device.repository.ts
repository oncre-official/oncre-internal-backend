import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { MerchantDevice, MerchantDeviceDocument } from '../model/merchant-device.model';

export class MerchantDeviceRepository extends BaseRepository<MerchantDeviceDocument> {
  constructor(@InjectModel(MerchantDevice.name) private merchantDeviceModel: Model<MerchantDeviceDocument>) {
    super(merchantDeviceModel);
  }
}
