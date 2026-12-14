import * as crypto from 'crypto';

import { OnboardingStep } from '../types/onboarding.interface';

import {
  generateOtp,
  isStepAtLeast,
  parseLogin,
  toPublicKey,
  verifySignature,
  hashIdNumber,
  hashOtp,
  maskIdNumber,
  maskPhone,
  namesMatch,
  payerNameMatches,
  normalizeRegNumber,
  safeEqual,
  sameBusinessName,
} from './index';

jest.mock('@on/config', () => ({ config: { kyc: { hashSecret: 'test-secret' } } }));

describe('onboarding helpers', () => {
  it('generates six-digit OTPs', () => {
    for (let i = 0; i < 50; i++) expect(generateOtp()).toMatch(/^\d{6}$/);
  });

  it('hashes OTPs consistently and never returns the code itself', () => {
    expect(hashOtp('482913')).toBe(hashOtp('482913'));
    expect(hashOtp('482913')).not.toBe(hashOtp('482914'));
    expect(hashOtp('482913')).not.toContain('482913');
  });

  it('hashes ID numbers per type', () => {
    expect(hashIdNumber('nin', '12345678901')).not.toBe(hashIdNumber('kyb', '12345678901'));
  });

  it('masks all but the last four digits', () => {
    expect(maskIdNumber('12345678901')).toBe('*******8901');
  });

  it('compares safely, including different lengths', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('CAC helpers', () => {
  it('stores RC numbers in one form', () => {
    expect(normalizeRegNumber('RC123456')).toBe('123456');
    expect(normalizeRegNumber(' rc 123-456 ')).toBe('123456');
    expect(normalizeRegNumber('123456')).toBe('123456');
    expect(normalizeRegNumber('bn 998877')).toBe('BN998877');
  });

  it('matches company names, ignoring case, punctuation and LTD / LIMITED / PLC', () => {
    expect(sameBusinessName('Acme Financial Services Limited', 'ACME FINANCIAL SERVICES LTD.')).toBe(true);
    expect(sameBusinessName('Acme Financial Services Ltd', 'acme  financial services')).toBe(true);
    expect(sameBusinessName('Acme Financial Services Ltd', 'Acme Finance Ltd')).toBe(false);
  });
});

describe('sign-in helpers', () => {
  it('reads a phone number or an email as the login', () => {
    expect(parseLogin(' Amaka@Mail.com ')).toEqual({ email: 'amaka@mail.com' });
    expect(parseLogin('09076990666')).toEqual({ countryCode: '234', phone: '9076990666' });
  });

  it('compares signup steps in order', () => {
    expect(isStepAtLeast(OnboardingStep.PIN_SET, OnboardingStep.NAME_CONFIRMED)).toBe(true);
    expect(isStepAtLeast(OnboardingStep.NIN_VERIFIED, OnboardingStep.PROFILE_COMPLETED)).toBe(false);
  });

  it('accepts a challenge signed by the phone key and rejects anything else', () => {
    const keyPairs = [
      crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }),
      crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
    ];

    for (const { publicKey, privateKey } of keyPairs) {
      const der = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
      const signature = crypto.sign('sha256', Buffer.from('challenge-1'), privateKey).toString('base64');

      expect(verifySignature(der, 'challenge-1', signature)).toBe(true);
      expect(verifySignature(der, 'challenge-2', signature)).toBe(false);
      expect(verifySignature(der, 'challenge-1', 'bad')).toBe(false);
    }
  });

  it('reads an iOS-style PKCS#1 RSA public key', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pkcs1 = publicKey.export({ format: 'der', type: 'pkcs1' }).toString('base64');
    const signature = crypto.sign('sha256', Buffer.from('abc'), privateKey).toString('base64');

    expect(verifySignature(pkcs1, 'abc', signature)).toBe(true);
    expect(() => toPublicKey('not-a-key')).toThrow('Invalid public key.');
  });

  describe('namesMatch (sign-up names vs NIN, NIN vs BVN)', () => {
    const record = { firstName: 'OKAFOR', middleName: 'EMEKA', lastName: 'CHINEDU' };

    it('ignores case, word order and middle names', () => {
      expect(namesMatch({ firstName: 'chinedu', lastName: 'OKAFOR' }, record)).toBe(true);
      expect(namesMatch({ firstName: ' Okafor ', lastName: 'chinedu' }, record)).toBe(true);
    });

    it('ignores punctuation', () => {
      expect(
        namesMatch({ firstName: "O'Kafor", lastName: 'Chinedu' }, { firstName: 'OKAFOR', lastName: 'CHINEDU' }),
      ).toBe(true);
      expect(namesMatch({ firstName: 'Chinedu.', lastName: 'Okafor-' }, record)).toBe(true);
    });

    it('needs both names on the record', () => {
      expect(namesMatch({ firstName: 'Chinedu', lastName: 'Bello' }, record)).toBe(false);
      expect(namesMatch({ firstName: 'Chinedu', lastName: '' }, record)).toBe(false);
    });
  });

  it('matches a payer bank name against the verified name', () => {
    const verified = { firstName: 'CHINEDU', lastName: 'OKAFOR' };
    expect(payerNameMatches('OKAFOR CHINEDU EMEKA', verified)).toBe(true);
    expect(payerNameMatches('EMEKA OBI', verified)).toBe(false);
    expect(payerNameMatches(undefined, verified)).toBe(false);
  });

  it('masks phone numbers', () => {
    expect(maskPhone('08012344821')).toBe('080****4821');
  });
});
