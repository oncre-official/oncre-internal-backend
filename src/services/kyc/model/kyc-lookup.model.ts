import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export enum KycLookupType {
  NIN = 'nin',
  BVN = 'bvn',
  CAC = 'cac',
  // a passed selfie check, keyed by merchant + BVN, never shared between users
  FACE = 'face',
}

// how long a provider's answer is reused before we pay for a fresh one
export const KYC_LOOKUP_TTL_DAYS = 30;

export type KycLookupDocument = HydratedDocument<KycLookup>;

/**
 * Cache of what the KYC provider returned for an id number, shared by all users.
 * Only the record itself (name, phone, company) is kept, the name check against the user happens in our code.
 * The number is never stored, only its hash, and the record is encrypted.
 */
@Schema({ collection: 'kyc_lookups', versionKey: false, timestamps: true })
export class KycLookup {
  @Prop({ type: String, enum: KycLookupType, required: true })
  type: KycLookupType;

  @Prop({ type: String, required: true })
  idNumberHash: string;

  @Prop({ type: String, required: true })
  provider: string;

  // the provider's result as encrypted json
  @Prop({ type: String, required: true })
  resultEncrypted: string;

  @Prop({ type: Date, required: true })
  fetchedAt: Date;

  // mongo deletes the document once this passes
  @Prop({ type: Date, required: true })
  expiresAt: Date;
}

export const KycLookupSchema = SchemaFactory.createForClass(KycLookup);

KycLookupSchema.index({ type: 1, idNumberHash: 1 }, { unique: true });
KycLookupSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
