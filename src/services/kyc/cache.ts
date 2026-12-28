import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { hashIdNumber } from '@on/app/onboarding/helpers';
import { decryptSecret, encryptSecret } from '@on/app/wallet/helpers';

import { KYC_LOOKUP_TTL_DAYS, KycLookup, KycLookupDocument, KycLookupType } from './model/kyc-lookup.model';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Keeps provider answers for 30 days so a retry, or the same number from another user, doesn't cost another call.
 * If the cache is down we just call the provider, it never blocks a check.
 */
@Injectable()
export class KycLookupCache {
  private readonly logger = new Logger(KycLookupCache.name);

  constructor(@InjectModel(KycLookup.name) private readonly lookups: Model<KycLookupDocument>) {}

  async get<T>(type: KycLookupType, idNumber: string): Promise<T | null> {
    try {
      const found = await this.lookups
        .findOne({ type, idNumberHash: this.hash(type, idNumber), expiresAt: { $gt: new Date() } })
        .lean()
        .exec();

      return found ? (JSON.parse(decryptSecret(found.resultEncrypted)) as T) : null;
    } catch (error) {
      this.logger.warn(`Could not read the ${type} lookup cache: ${(error as Error)?.message}`);
      return null;
    }
  }

  async set(type: KycLookupType, idNumber: string, provider: string, result: unknown): Promise<void> {
    const now = new Date();

    try {
      await this.lookups
        .updateOne(
          { type, idNumberHash: this.hash(type, idNumber) },
          {
            $set: {
              provider,
              resultEncrypted: encryptSecret(JSON.stringify(result)),
              fetchedAt: now,
              expiresAt: new Date(now.getTime() + KYC_LOOKUP_TTL_DAYS * DAY_MS),
            },
          },
          { upsert: true },
        )
        .exec();
    } catch (error) {
      this.logger.warn(`Could not save the ${type} lookup cache: ${(error as Error)?.message}`);
    }
  }

  // its own hash, so a cache entry can't be matched to a merchant_kyc record
  private hash(type: KycLookupType, idNumber: string): string {
    return hashIdNumber(`lookup:${type}`, idNumber.trim().toUpperCase());
  }
}
