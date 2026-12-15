import { ForbiddenException } from '@nestjs/common';

import { id, mockRepo } from '@on/test-utils/mocks';

import { StaffGuard } from './staff.guard';

function contextFor(user: unknown): any {
  const request = { user, headers: {}, originalUrl: '/api/v1/merchants', method: 'GET', connection: {} };
  return { switchToHttp: () => ({ getRequest: () => request }) };
}

function setup(roleName: string | null) {
  const role = mockRepo();
  role.findById.mockResolvedValue(roleName ? { name: roleName } : null);
  const log = mockRepo();
  log.create.mockResolvedValue({});

  return { guard: new StaffGuard({} as any, role, log), log };
}

describe('StaffGuard', () => {
  it.each(['merchant', 'customer'])('refuses %s accounts and logs it', async (name) => {
    const t = setup(name);

    await expect(t.guard.canActivate(contextFor({ _id: id(), roleId: id() }))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(t.log.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'ACCESS_DENIED' }));
  });

  it('lets any staff role through, including ones admins add later', async () => {
    for (const name of ['admin', 'recovery-officer', 'field-agent', 'auditor']) {
      await expect(setup(name).guard.canActivate(contextFor({ _id: id(), roleId: id() }))).resolves.toBe(true);
    }
  });

  it('refuses a user with no role', async () => {
    const t = setup(null);

    await expect(t.guard.canActivate(contextFor({ _id: id() }))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
