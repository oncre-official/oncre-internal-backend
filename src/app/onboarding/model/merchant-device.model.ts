import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { IMerchantDevice } from '../types/device.interface';

export type MerchantDeviceDocument = HydratedDocument<MerchantDevice>;

@Schema({ collection: 'merchant_devices', versionKey: false, timestamps: true })
export class MerchantDevice extends Document implements IMerchantDevice {
  @ApiProperty()
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: ObjectId;

  @ApiProperty()
  @Prop({ type: String, required: true })
  deviceId: string;

  @ApiPropertyOptional()
  @Prop({ type: String })
  platform?: string;

  @ApiPropertyOptional()
  @Prop({ type: String })
  deviceName?: string;

  @Prop({ type: String })
  biometricPublicKey?: string;

  @ApiPropertyOptional()
  @Prop({ type: Date })
  biometricEnabledAt?: Date;

  @Prop({ type: String })
  challengeHash?: string;

  @Prop({ type: Date })
  challengeExpiresAt?: Date;

  @ApiPropertyOptional()
  @Prop({ type: Date })
  lastUsedAt?: Date;

  @Prop({ type: String })
  pushToken?: string;

  @Prop({ type: Date })
  pushTokenUpdatedAt?: Date;

  @ApiPropertyOptional()
  @Prop({ type: Date })
  signedOutAt?: Date;
}

export const MerchantDeviceSchema = SchemaFactory.createForClass(MerchantDevice);

// the phone's own id, so the same phone can be on two accounts
MerchantDeviceSchema.index({ userId: 1, deviceId: 1 }, { unique: true });
MerchantDeviceSchema.index({ pushToken: 1 }, { sparse: true });
