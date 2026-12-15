import { UnauthorizedException } from '@nestjs/common';

import { chain, id, mockRepo } from '@on/test-utils/mocks';

import { JwtStrategy } from './jwt.strategy';

jest.mock('@on/config', () => ({ config: { jwt: { secret: 'test-secret' } } }));

const merchantRoleId = id();

function setup(options: { roleId?: unknown; userStatus?: string; merchantStatus?: string; sv?: number } = {}) {
  const user: Record<string, unknown> = {
    _id: id(),
    roleId: options.roleId ?? merchantRoleId,
    status: options.userStatus ?? 'active',
  };
  const userRepo = mockRepo();
  userRepo.findById.mockResolvedValue(user);
  const onboarding = mockRepo();
  onboarding.findOne.mockResolvedValue({ sessionVersion: options.sv ?? 0 });
  const role = mockRepo();
  role.findOne.mockResolvedValue({ _id: merchantRoleId, name: 'merchant' });
  const merchantModel = { findOne: jest.fn(() => chain({ status: options.merchantStatus ?? 'active' })) };

  const strategy = new JwtStrategy(userRepo, onboarding, role, merchantModel as any);

  return { strategy, user };
}

describe('JwtStrategy', () => {
  it('merchant token: puts the device id and onboarding record on the request', async () => {
    const t = setup();

    const result = await t.strategy.validate({ _id: String(t.user._id), sv: 0, did: 'device-1' });

    expect(result.deviceId).toBe('device-1');
    expect(result.merchantOnboarding).toEqual({ sessionVersion: 0 });
  });

  it('a merchant deactivated by staff is stopped straight away', async () => {
    const t = setup({ merchantStatus: 'in_active' });

    await expect(t.strategy.validate({ _id: String(t.user._id), sv: 0 })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('old session after a PIN reset is refused', async () => {
    const t = setup({ sv: 1 });

    await expect(t.strategy.validate({ _id: String(t.user._id), sv: 0 })).rejects.toThrow('session has ended');
  });

  it('a merchant with a password-login token (no sv) is refused', async () => {
    const t = setup();

    await expect(t.strategy.validate({ _id: String(t.user._id) })).rejects.toThrow('OnCRE app');
  });

  it('staff tokens are unchanged', async () => {
    const t = setup({ roleId: id() });

    await expect(t.strategy.validate({ _id: String(t.user._id) })).resolves.toBe(t.user);
  });
});
