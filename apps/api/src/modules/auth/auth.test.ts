import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tokenFromMail } from '../../lib/mail.js';
import { createTestApp, hasTestDb, signUp } from '../../test/helpers.js';

describe.skipIf(!hasTestDb)('authentification', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const post = (url: string, payload: object) => t.app.inject({ method: 'POST', url, payload });

  it('inscrit, puis connecte avec les mêmes identifiants', async () => {
    const user = await signUp(t.app);
    const me = await user.call('GET', '/v1/me');
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ email: user.email, plan: 'free' });

    const login = await post('/v1/auth/login', {
      email: user.email.toUpperCase(),
      password: user.password,
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().accessToken).toBeTypeOf('string');
  });

  it('ne stocke ni le mot de passe ni le jeton de rafraîchissement en clair', async () => {
    const user = await signUp(t.app);
    const row = await t.db.user.findUniqueOrThrow({
      where: { email: user.email },
      include: { sessions: true },
    });
    expect(row.passwordHash).not.toContain(user.password);
    expect(row.sessions[0]?.tokenHash).not.toBe(user.tokens.refreshToken);
  });

  it('refuse un e-mail déjà utilisé, un mot de passe faible ou erroné', async () => {
    const user = await signUp(t.app);
    expect(
      (
        await post('/v1/auth/register', {
          email: user.email,
          password: user.password,
          acceptTerms: true,
          oldEnough: true,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await post('/v1/auth/register', {
          email: 'x@test.local',
          password: 'court',
          acceptTerms: true,
          oldEnough: true,
        })
      ).statusCode,
    ).toBe(400);
    // Sans consentement explicite au traitement des données de santé : aucun compte.
    expect(
      (
        await post('/v1/auth/register', {
          email: 'sans-consentement@test.local',
          password: 'correct-horse-battery-staple',
        })
      ).statusCode,
    ).toBe(400);
    const bad = await post('/v1/auth/login', {
      email: user.email,
      password: 'mauvais-mot-de-passe',
    });
    expect(bad.statusCode).toBe(401);
    const unknown = await post('/v1/auth/login', {
      email: 'inconnu@test.local',
      password: 'peu-importe-ici',
    });
    // Même réponse que le compte existe ou non (pas d'énumération).
    expect(unknown.json()).toEqual(bad.json());
  });

  it('fait tourner le jeton de rafraîchissement et détecte sa réutilisation', async () => {
    const user = await signUp(t.app);
    const first = await post('/v1/auth/refresh', { refreshToken: user.tokens.refreshToken });
    expect(first.statusCode).toBe(200);
    const rotated = first.json().refreshToken as string;
    expect(rotated).not.toBe(user.tokens.refreshToken);

    // Rejouer l'ancien jeton : refusé, et la session rotée est révoquée aussi.
    expect(
      (await post('/v1/auth/refresh', { refreshToken: user.tokens.refreshToken })).statusCode,
    ).toBe(401);
    expect((await post('/v1/auth/refresh', { refreshToken: rotated })).statusCode).toBe(401);
  });

  it('déconnecte la session', async () => {
    const user = await signUp(t.app);
    expect(
      (await post('/v1/auth/logout', { refreshToken: user.tokens.refreshToken })).statusCode,
    ).toBe(204);
    expect(
      (await post('/v1/auth/refresh', { refreshToken: user.tokens.refreshToken })).statusCode,
    ).toBe(401);
  });

  it('rejette un jeton d’accès falsifié', async () => {
    const user = await signUp(t.app);
    const forged = user.tokens.accessToken.slice(0, -4) + 'AAAA';
    const res = await t.app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { authorization: `Bearer ${forged}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('vérifie l’adresse e-mail par un lien à usage unique', async () => {
    const user = await signUp(t.app, { verified: false });
    expect((await user.call('GET', '/v1/me')).json().emailVerified).toBe(false);
    const token = tokenFromMail(t.mailer.last(user.email, 'verify-email'));
    expect(token).toBeTypeOf('string');
    expect((await post('/v1/auth/verify-email', { token })).statusCode).toBe(204);
    expect((await user.call('GET', '/v1/me')).json().emailVerified).toBe(true);
    // Usage unique.
    expect((await post('/v1/auth/verify-email', { token })).statusCode).toBe(400);
    // Renvoi : déjà vérifiée.
    const again = await user.call('POST', '/v1/auth/verify-email/request');
    expect(again.json()).toEqual({ alreadyVerified: true });
  });

  it('réinitialise le mot de passe sans révéler l’existence du compte', async () => {
    const user = await signUp(t.app);
    const unknown = await post('/v1/auth/password/forgot', { email: 'personne@test.local' });
    const known = await post('/v1/auth/password/forgot', { email: user.email });
    expect(unknown.statusCode).toBe(202);
    expect(known.statusCode).toBe(202);
    expect(t.mailer.last('personne@test.local', 'reset-password')).toBeUndefined();

    const token = tokenFromMail(t.mailer.last(user.email, 'reset-password'));
    const password = 'un-nouveau-mot-de-passe-solide';
    expect((await post('/v1/auth/password/reset', { token, password })).statusCode).toBe(204);
    // Toutes les sessions sont révoquées ; l'ancien mot de passe ne fonctionne plus.
    expect(
      (await post('/v1/auth/refresh', { refreshToken: user.tokens.refreshToken })).statusCode,
    ).toBe(401);
    expect(
      (await post('/v1/auth/login', { email: user.email, password: user.password })).statusCode,
    ).toBe(401);
    expect((await post('/v1/auth/login', { email: user.email, password })).statusCode).toBe(200);
    expect((await post('/v1/auth/password/reset', { token, password })).statusCode).toBe(400);
    expect(t.mailer.last(user.email, 'password-changed')).toBeDefined();
  });

  it('change le mot de passe et déconnecte les autres appareils', async () => {
    const user = await signUp(t.app);
    const other = (
      await post('/v1/auth/login', {
        email: user.email,
        password: user.password,
        deviceName: 'Tablette',
      })
    ).json();
    const wrong = await user.call('POST', '/v1/auth/password/change', {
      currentPassword: 'pas-le-bon-mot-de-passe',
      newPassword: 'nouveau-mot-de-passe-solide',
    });
    expect(wrong.statusCode).toBe(401);
    const res = await user.call('POST', '/v1/auth/password/change', {
      currentPassword: user.password,
      newPassword: 'nouveau-mot-de-passe-solide',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().refreshToken).toBeTypeOf('string');
    expect((await post('/v1/auth/refresh', { refreshToken: other.refreshToken })).statusCode).toBe(
      401,
    );
  });

  it('liste les appareils connectés et en déconnecte un', async () => {
    const user = await signUp(t.app);
    await post('/v1/auth/login', {
      email: user.email,
      password: user.password,
      deviceName: 'iPhone',
    });
    const list = (await user.call('GET', '/v1/auth/sessions')).json().sessions;
    expect(list).toHaveLength(2);
    expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const phone = list.find((s: { deviceName: string }) => s.deviceName === 'iPhone');
    expect((await user.call('DELETE', `/v1/auth/sessions/${phone.id}`)).statusCode).toBe(204);
    expect((await user.call('GET', '/v1/auth/sessions')).json().sessions).toHaveLength(1);
    expect((await user.call('DELETE', `/v1/auth/sessions/${phone.id}`)).statusCode).toBe(404);
  });

  it('met à jour le profil personnel du compte', async () => {
    const user = await signUp(t.app);
    const res = await user.call('PATCH', '/v1/me', {
      firstName: 'Léa',
      locale: 'en',
      timezone: 'America/Montreal',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      firstName: 'Léa',
      locale: 'en',
      timezone: 'America/Montreal',
    });
    expect((await user.call('PATCH', '/v1/me', { timezone: 'Mars/Olympus' })).statusCode).toBe(400);
  });
});
