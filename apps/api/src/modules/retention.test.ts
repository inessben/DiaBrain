import { randomUUID } from 'node:crypto';
import { RETENTION } from '@diabrain/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InactiveAccounts } from '../services/inactive-accounts.js';
import { createTestApp, hasTestDb, signUp } from '../test/helpers.js';

const DAY_MS = 24 * 3600_000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS);

describe.skipIf(!hasTestDb)('règles de conservation', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const { inactiveAccountDays: limit, inactiveNoticeDays: notice } = RETENTION;

  async function account(lastActive: number, noticed?: number) {
    const user = await signUp(t.app);
    const profileId = (await user.call('POST', '/v1/profiles', { firstName: 'Alex' })).json()
      .id as string;
    const { id } = await t.db.user.update({
      where: { email: user.email },
      data: {
        lastActiveAt: ago(lastActive),
        ...(noticed !== undefined && { inactivityNoticeAt: ago(noticed) }),
      },
    });
    return {
      ...user,
      id,
      profileId,
      row: () => t.db.user.findUnique({ where: { id } }),
      mail: () => t.mailer.last(user.email, 'account-inactive'),
    };
  }
  const run = () => t.app.services.inactiveAccounts.run();

  it('prévient une seule fois, puis efface le compte et ses fichiers après le délai', async () => {
    const u = await account(limit - notice + 1);
    await run();
    expect(u.mail()?.text).toContain('/connexion');
    const sent = t.mailer.outbox.length;
    await run();
    expect(t.mailer.outbox).toHaveLength(sent);
    expect(await u.row()).not.toBeNull();

    const storageKey = `vault/${randomUUID()}`;
    t.storage.put(storageKey, Buffer.from('x'));
    await t.db.vaultDocument.create({
      data: {
        profileId: u.profileId,
        title: 'Ordonnance',
        kind: 'PRESCRIPTION',
        storageKey,
        mimeType: 'application/pdf',
        sizeBytes: 1,
      },
    });
    await t.db.user.update({
      where: { id: u.id },
      data: { lastActiveAt: ago(limit + 1), inactivityNoticeAt: ago(notice + 1) },
    });
    await run();
    expect(await u.row()).toBeNull();
    expect(await t.db.profile.count({ where: { id: u.profileId } })).toBe(0);
    expect(t.storage.files.has(storageKey)).toBe(false);
  });

  it('n’efface jamais sans délai après l’e-mail, même si le worker était arrêté', async () => {
    const u = await account(limit + 400);
    await run();
    expect(u.mail()).toBeDefined();
    expect(await u.row()).not.toBeNull();
    const recent = await account(limit + 400, notice - 1);
    await run();
    expect(await recent.row()).not.toBeNull();
  });

  it('se reconnecter annule la suppression', async () => {
    const u = await account(limit + 1, notice + 1);
    const res = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: u.email, password: u.password },
    });
    expect(res.statusCode).toBe(200);
    await run();
    expect((await u.row())?.inactivityNoticeAt).toBeNull();
  });

  it('épargne DiaBrain+ en cours et un lien d’urgence encore utilisé, puis prévient à nouveau', async () => {
    const plus = await account(limit + 1, notice + 1);
    await t.db.user.update({ where: { id: plus.id }, data: { plan: 'PLUS' } });
    const linked = await account(limit + 1, notice + 1);
    await t.db.emergencyShare.create({
      data: {
        profileId: linked.profileId,
        label: 'École',
        tokenHash: randomUUID(),
        lastAccessAt: ago(10),
      },
    });
    await run();
    expect((await plus.row())?.inactivityNoticeAt).toBeNull();
    expect((await linked.row())?.inactivityNoticeAt).toBeNull();

    await t.db.user.update({ where: { id: plus.id }, data: { planExpiresAt: ago(1) } });
    await run();
    expect(plus.mail()).toBeDefined();
    expect(await plus.row()).not.toBeNull();
  });

  it('e-mail refusé par le fournisseur : le compte n’est pas considéré comme prévenu', async () => {
    const u = await account(limit + 1);
    const refuse = async () => {
      throw new Error('brevo 503');
    };
    const service = new InactiveAccounts(
      t.db,
      t.app.services.account,
      { send: async () => undefined, sendNow: refuse },
      'https://app.test',
    );
    expect(await service.run()).toMatchObject({ warned: 0 });
    expect((await u.row())?.inactivityNoticeAt).toBeNull();
  });

  it('purge les traces d’accès trop anciennes, garde les autres', async () => {
    const profileId = randomUUID();
    const base = { profileId, action: 'read-shared', entity: 'my-brain' };
    await t.db.auditLog.createMany({
      data: [
        { ...base, createdAt: ago(RETENTION.auditDays + 1) },
        { ...base, createdAt: ago(RETENTION.auditDays - 1) },
      ],
    });
    await t.app.services.audit.purge(ago(RETENTION.auditDays));
    expect(await t.db.auditLog.count({ where: { profileId } })).toBe(1);
  });

  it('refuse une inscription sans déclaration d’âge', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email: `age-${randomUUID()}@test.local`,
        password: 'correct-horse-battery-staple',
        acceptTerms: true,
      },
    });
    expect(res.statusCode).toBe(400);
  });
});
