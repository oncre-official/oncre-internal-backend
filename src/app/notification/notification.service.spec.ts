import { id, mockRepo } from '@on/test-utils/mocks';

import { NotificationService } from './notification.service';
import { NotificationType, PushStatus } from './types/notification.interface';

function setup(configured = true) {
  const notification = mockRepo({ findPushCandidates: jest.fn() } as any);
  const devices = mockRepo();
  const push = { isConfigured: jest.fn().mockReturnValue(configured), send: jest.fn() };

  return { service: new NotificationService(notification, devices, push as any), notification, devices, push };
}

describe('NotificationService', () => {
  it('saves in-app; push only when asked', async () => {
    const t = setup();
    const userId = id();

    await t.service.notify({ userId, type: NotificationType.WALLET_READY, title: 'Ready', body: 'Ready', push: true });
    await t.service.notify({ userId, type: NotificationType.BVN_SUBMITTED, title: 'BVN', body: 'BVN' });

    expect(t.notification.create.mock.calls[0][0].push.status).toBe(PushStatus.PENDING);
    expect(t.notification.create.mock.calls[1][0].push.status).toBe(PushStatus.NOT_REQUESTED);
  });

  it('never throws, so the action that triggered it still succeeds', async () => {
    const t = setup();
    t.notification.create.mockRejectedValue(new Error('db down'));

    await expect(
      t.service.notify({ userId: id(), type: NotificationType.WALLET_READY, title: 'x', body: 'x' }),
    ).resolves.toBeUndefined();
  });

  it('without Firebase keys, pending pushes are skipped (in-app list still works)', async () => {
    const t = setup(false);

    await t.service.sendPendingPushes();

    expect(t.notification.updateMany).toHaveBeenCalledWith(
      { 'push.status': PushStatus.PENDING },
      { $set: { 'push.status': PushStatus.SKIPPED, 'push.lastError': 'push not configured' } },
    );
    expect(t.push.send).not.toHaveBeenCalled();
  });

  it('sends to every phone with a token and removes dead tokens', async () => {
    const t = setup();
    const item = {
      _id: id(),
      userId: id(),
      type: NotificationType.PAYMENT_RECEIVED,
      title: 'Payment received',
      body: '₦100,000',
      data: { caseId: 'c1' },
      push: { attempts: 1 },
    };
    t.notification.findPushCandidates.mockResolvedValue([item._id]);
    t.notification.find.mockResolvedValue([item]);
    t.devices.find.mockResolvedValue([{ pushToken: 'good' }, { pushToken: 'dead' }]);
    t.push.send.mockResolvedValue([
      { token: 'good', sent: true, invalidToken: false },
      { token: 'dead', sent: false, invalidToken: true },
    ]);

    await t.service.sendPendingPushes();

    expect(t.push.send).toHaveBeenCalledWith(['good', 'dead'], {
      title: 'Payment received',
      body: '₦100,000',
      data: { type: NotificationType.PAYMENT_RECEIVED, notificationId: String(item._id), caseId: 'c1' },
    });
    expect(t.devices.updateMany).toHaveBeenCalledWith(
      { pushToken: { $in: ['dead'] } },
      { $unset: { pushToken: 1, pushTokenUpdatedAt: 1 } },
    );
    expect(t.notification.updateOne.mock.calls.at(-1)[1].$set['push.status']).toBe(PushStatus.SENT);
  });

  it('no phone with a token -> skipped', async () => {
    const t = setup();
    const item = {
      _id: id(),
      userId: id(),
      type: NotificationType.WALLET_READY,
      title: 't',
      body: 'b',
      push: { attempts: 1 },
    };
    t.notification.findPushCandidates.mockResolvedValue([item._id]);
    t.notification.find.mockResolvedValue([item]);

    await t.service.sendPendingPushes();

    expect(t.push.send).not.toHaveBeenCalled();
    expect(t.notification.updateOne.mock.calls.at(-1)[1].$set['push.status']).toBe(PushStatus.SKIPPED);
  });

  it('failed send is retried, then marked failed after 3 tries', async () => {
    const t = setup();
    const item = {
      _id: id(),
      userId: id(),
      type: NotificationType.WALLET_READY,
      title: 't',
      body: 'b',
      push: { attempts: 1 },
    };
    t.notification.findPushCandidates.mockResolvedValue([item._id]);
    t.notification.find.mockResolvedValue([item]);
    t.devices.find.mockResolvedValue([{ pushToken: 'good' }]);
    t.push.send.mockResolvedValue([{ token: 'good', sent: false, invalidToken: false, error: 'UNAVAILABLE' }]);

    await t.service.sendPendingPushes();
    expect(t.notification.updateOne.mock.calls.at(-1)[1].$set['push.status']).toBe(PushStatus.PENDING);

    item.push.attempts = 3;
    await t.service.sendPendingPushes();
    expect(t.notification.updateOne.mock.calls.at(-1)[1].$set['push.status']).toBe(PushStatus.FAILED);
  });

  it('marking another user notification as read is not found', async () => {
    const t = setup();

    await expect(t.service.markRead(id(), String(id()))).rejects.toThrow('Notification not found.');
    await expect(t.service.markRead(id(), 'not-an-id')).rejects.toThrow('Notification not found.');
  });
});
