import { ForbiddenException } from '@nestjs/common';
import mongoose from 'mongoose';

import { MerchantSchema } from '@on/app/merchant/model/merchant.model';
import { id, mockRepo } from '@on/test-utils/mocks';

import { UserSchema } from './model/user.model';
import { UserService } from './user.service';

function setup(roleName = 'admin') {
  const user = { _id: id(), roleId: id(), phone: '8012345678', email: 'old@oncre.com' };
  const userRepo = mockRepo();
  userRepo.findById.mockResolvedValue(user);
  const role = mockRepo();
  role.findById.mockResolvedValue({ name: roleName });
  const termii = { sendMessage: jest.fn().mockResolvedValue({}) };

  const service = new UserService(userRepo, termii as any, mockRepo(), role);

  return { service, user, userRepo, termii };
}

describe('UserService.update', () => {
  it('only email and phone are saved, a role or password in the body is ignored', async () => {
    const t = setup();

    await t.service.update(
      t.user as any,
      {
        countryCode: '234',
        phone: '8012345678',
        email: 'New@OnCRE.com ',
        roleId: id() as any,
        password: 'plain-text',
        status: 'active',
      } as any,
    );

    expect(t.userRepo.updateById).toHaveBeenCalledWith(t.user._id, { email: 'new@oncre.com' });
  });

  it("a merchant can't change their phone with just a token", async () => {
    const t = setup('merchant');

    await expect(
      t.service.update(t.user as any, { countryCode: '234', phone: '8099999999' } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.userRepo.updateById).not.toHaveBeenCalled();
  });
});

describe('User JSON', () => {
  const User = mongoose.models.UserJsonTest ?? mongoose.model('UserJsonTest', UserSchema);
  const Merchant = mongoose.models.MerchantJsonTest ?? mongoose.model('MerchantJsonTest', MerchantSchema);

  it('never includes the password or PIN hash', () => {
    const json = new User({ phone: '8012345678', roleId: id(), password: 'hash-1', pin: 'hash-2' }).toJSON();

    expect(json).not.toHaveProperty('password');
    expect(json).not.toHaveProperty('pin');
    expect(json).toHaveProperty('phone', '8012345678');
  });

  it('also when the user is populated into another record', () => {
    const user = new User({ phone: '8012345678', roleId: id(), password: 'hash-1', pin: 'hash-2' });
    const merchant = new Merchant({ name: 'Shop', phone: '8012345678' });
    merchant.set('userId', user);

    const json = JSON.parse(JSON.stringify(merchant));

    expect(json.userId).toHaveProperty('phone', '8012345678');
    expect(json.userId).not.toHaveProperty('password');
    expect(json.userId).not.toHaveProperty('pin');
  });
});
