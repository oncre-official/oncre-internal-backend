import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiHideProperty, ApiProperty } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { Role } from '@on/app/role/model/role.model';
import { Staff } from '@on/app/staff/model/staff.model';
import { UserStatus } from '@on/enum';

import { IUser } from '../types/user.interface';

export type UserDocument = HydratedDocument<User>;

@Schema({ collection: 'users', versionKey: false, timestamps: true })
export class User extends Document implements IUser {
  @ApiProperty()
  @Prop({ type: String, required: true, default: '234' })
  countryCode: string;

  @ApiProperty()
  @Prop({ type: String, required: false })
  phone: string;

  @ApiProperty()
  @Prop({ type: String, required: false, unique: true, sparse: true })
  email: string;

  @ApiProperty()
  @Prop({ type: Types.ObjectId, ref: 'Role', required: true })
  roleId: ObjectId;

  @ApiProperty()
  @Prop({ type: String, required: false })
  password: string;

  @ApiProperty()
  @Prop({ type: String, required: false })
  pin: string;

  @ApiProperty()
  @Prop({ type: Boolean, required: true, default: false })
  phoneVerified: boolean;

  @ApiProperty()
  @Prop({ type: Boolean, required: true, default: false })
  emailVerified: boolean;

  @ApiProperty()
  @Prop({ type: Boolean, required: true, default: false })
  passwordChanged: boolean;

  @ApiProperty()
  @Prop({ enum: UserStatus, required: true, default: UserStatus.INACTIVE })
  status: UserStatus;

  @ApiProperty()
  @Prop({ type: Date })
  lastLogin: Date;

  /**
   * UTILITY
   */
  @ApiHideProperty()
  role: Role;

  @ApiHideProperty()
  staff: Staff;
}

export const UserSchema = SchemaFactory.createForClass(User);

// never send the password or PIN hash out, including when a user is populated into another record
UserSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    Reflect.deleteProperty(ret, 'password');
    Reflect.deleteProperty(ret, 'pin');
    return ret;
  },
});
UserSchema.set('toObject', { virtuals: true });

UserSchema.index({ countryCode: 1, phone: 1 }, { unique: true });

UserSchema.virtual('phoneNumber').get(function () {
  return `${this.countryCode}${this.phone}`;
});

UserSchema.virtual('role', {
  ref: 'Role',
  localField: 'roleId',
  foreignField: '_id',
  justOne: true,
});

UserSchema.virtual('staff', {
  ref: 'Staff',
  localField: '_id',
  foreignField: 'userId',
  justOne: true,
});
