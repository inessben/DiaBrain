import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
      (await post('/v1/auth/register', { email: user.email, password: user.password })).statusCode,
    ).toBe(409);
    expect(
      (await post('/v1/auth/register', { email: 'x@test.local', password: 'court' })).statusCode,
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
});
