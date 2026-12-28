import { Inject, Injectable } from '@nestjs/common';

import { config } from '@on/config';

import { ProviderRegistry } from '../registry';

import { KycLookupCache } from './cache';
import { KycLookupType } from './model/kyc-lookup.model';
import {
  IBusinessCheckRequest,
  IBusinessCheckResult,
  IBvnCheckRequest,
  IBvnCheckResult,
  IFaceCheckRequest,
  IFaceCheckResult,
  IKycProvider,
  INinCheckRequest,
  INinCheckResult,
  KYC_ADAPTERS,
  KycProviderName,
} from './type';

/**
 * KYC checks. Uses KYC_PROVIDER by default, or kyc.use('qoreid') for a specific provider.
 *
 * NIN, BVN and CAC answers are cached for 30 days (see KycLookupCache). Only found records are cached,
 * so a typo or a provider hiccup is asked again next time.
 * A passed face check is cached too, but per merchant + BVN. Keyed on the BVN alone, anyone who knew a
 * verified BVN would skip the selfie for 30 days.
 */
@Injectable()
export class KycService extends ProviderRegistry<KycProviderName, IKycProvider> {
  constructor(
    @Inject(KYC_ADAPTERS) adapters: IKycProvider[],
    private readonly cache: KycLookupCache,
  ) {
    super('KYC', adapters, config.providers.kyc as KycProviderName);
  }

  async verifyNin(request: INinCheckRequest): Promise<INinCheckResult> {
    // with names and no recordOnly, the provider decides the match, so the answer depends on the names sent
    const recordOnly = request.recordOnly || !request.firstName || !request.lastName;
    if (!recordOnly) return await this.use().verifyNin(request);

    return await this.cached(KycLookupType.NIN, request.nin, () => this.use().verifyNin(request));
  }

  async verifyBusiness(request: IBusinessCheckRequest): Promise<IBusinessCheckResult> {
    return await this.cached(KycLookupType.CAC, request.regNumber, () => this.use().verifyBusiness(request));
  }

  // the names sent don't change the answer, we compare names ourselves
  async verifyBvn(request: IBvnCheckRequest): Promise<IBvnCheckResult> {
    return await this.cached(KycLookupType.BVN, request.bvn, () => this.use().verifyBvn(request));
  }

  async verifyFace(request: IFaceCheckRequest): Promise<IFaceCheckResult> {
    return await this.cached(KycLookupType.FACE, `${request.userId}:${request.bvn}`, () =>
      this.use().verifyFace(request),
    );
  }

  private async cached<T extends { provider: KycProviderName; verified: boolean }>(
    type: KycLookupType,
    idNumber: string,
    check: () => Promise<T>,
  ): Promise<T> {
    const saved = await this.cache.get<T>(type, idNumber);
    if (saved) return saved;

    const result = await check();
    if (result.verified) await this.cache.set(type, idNumber, result.provider, result);

    return result;
  }
}
