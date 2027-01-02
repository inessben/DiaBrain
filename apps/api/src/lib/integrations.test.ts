import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { ClamAvScanner } from './antivirus.js';
import { BrevoMailer, parseSender } from './mail.js';
import { ExpoPushGateway, WebPushGateway, isAllowedWebPushEndpoint } from './push.js';
import { SecretBox } from './secret-box.js';

const key = (n: number) => Buffer.alloc(32, n);

describe('SecretBox : chiffrement applicatif', () => {
  it('chiffre, déchiffre et refuse toute altération', () => {
    const box = new SecretBox([{ kid: 'k1', key: key(1) }]);
    const sealed = box.seal('ExponentPushToken[abc]', 'push-device');
    expect(sealed).not.toContain('abc');
    expect(box.seal('x')).not.toBe(box.seal('x')); // IV aléatoire
    expect(box.open(sealed, 'push-device')).toBe('ExponentPushToken[abc]');
    // Mauvais contexte, valeur modifiée : refus (chiffrement authentifié).
    expect(() => box.open(sealed, 'mail-queue')).toThrow();
    const parts = sealed.split('.');
    parts[4] = Buffer.from('autre').toString('base64url');
    expect(() => box.open(parts.join('.'), 'push-device')).toThrow();
  });

  it('rotation de clés : l’ancienne déchiffre, la nouvelle chiffre', () => {
    const old = new SecretBox([{ kid: 'k1', key: key(1) }]);
    const sealed = old.seal('secret');
    const rotated = new SecretBox([
      { kid: 'k2', key: key(2) },
      { kid: 'k1', key: key(1) },
    ]);
    expect(rotated.open(sealed)).toBe('secret');
    expect(rotated.needsReseal(sealed)).toBe(true);
    const resealed = rotated.reseal(sealed);
    expect(resealed.split('.')[1]).toBe('k2');
    expect(() => old.open(resealed)).toThrow(/k2/);
  });

  it('lit le trousseau de la configuration et refuse une clé trop courte', () => {
    const box = SecretBox.fromConfig(`a:${key(3).toString('base64url')}`, 'inutile');
    expect(box.open(box.seal('ok'))).toBe('ok');
    expect(() => SecretBox.fromConfig('a:court', 'x')).toThrow(/32 octets/);
    // Sans configuration (développement) : clé dérivée, stable.
    const dev = SecretBox.fromConfig(undefined, 'secret-de-dev-secret-de-dev-123456');
    expect(
      SecretBox.fromConfig(undefined, 'secret-de-dev-secret-de-dev-123456').open(dev.seal('v')),
    ).toBe('v');
  });
});

describe('Web Push et Expo', () => {
  it('n’accepte que les services push des navigateurs', () => {
    expect(isAllowedWebPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://localhost/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('http://fcm.googleapis.com/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://fcm.googleapis.com.evil.test/abc')).toBe(false);
  });

  it('signe un jeton VAPID valide et envoie un signal sans contenu', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = privateKey.export({ format: 'jwk' });
    const pub = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(jwk.x!, 'base64url'),
      Buffer.from(jwk.y!, 'base64url'),
    ]).toString('base64url');
    const calls: { url: string; init: RequestInit }[] = [];
    const gateway = new WebPushGateway(pub, jwk.d!, 'mailto:ops@diabrain.test', (async (
      url: string,
      init: RequestInit,
    ) => {
      calls.push({ url, init });
      return new Response(null, { status: 201 });
    }) as typeof fetch);

    const jwt = gateway.vapidToken('https://fcm.googleapis.com');
    const [h, p, s] = jwt.split('.');
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(s!, 'base64url'),
      ),
    ).toBe(true);
    expect(JSON.parse(Buffer.from(p!, 'base64url').toString())).toMatchObject({
      aud: 'https://fcm.googleapis.com',
      sub: 'mailto:ops@diabrain.test',
    });

    const sub = JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: {} });
    expect(
      await gateway.send(sub, { title: 'DiaBrain', body: 'Rappel', data: { kind: 'reminder' } }),
    ).toEqual({ ok: true });
    expect(calls[0]!.init.body).toBeUndefined();
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toMatch(
      /^vapid t=.+, k=/,
    );

    const expired = new WebPushGateway(
      pub,
      jwk.d!,
      'mailto:x',
      (async () => new Response(null, { status: 410 })) as unknown as typeof fetch,
    );
    expect(await expired.send(sub, { title: '', body: '', data: {} })).toMatchObject({
      ok: false,
      permanent: true,
    });
  });

  it('Expo : distingue jeton invalide et indisponibilité', async () => {
    const reply = (body: object, status = 200) =>
      new ExpoPushGateway(
        undefined,
        (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch,
      );
    const msg = { title: 'DiaBrain', body: 'x', data: {} };
    expect(await reply({ data: { status: 'ok' } }).send('t', msg)).toEqual({ ok: true });
    expect(
      await reply({ data: { status: 'error', details: { error: 'DeviceNotRegistered' } } }).send(
        't',
        msg,
      ),
    ).toMatchObject({ ok: false, permanent: true });
    expect(await reply({}, 503).send('t', msg)).toMatchObject({ ok: false, permanent: false });
  });
});

describe('e-mails et antivirus', () => {
  it('Brevo : envoie le message et lève une erreur si le fournisseur échoue', async () => {
    expect(parseSender('DiaBrain <no-reply@diabrain.fr>')).toEqual({
      name: 'DiaBrain',
      email: 'no-reply@diabrain.fr',
    });
    let sent: { body: string; headers: Record<string, string> } | undefined;
    const ok = new BrevoMailer('cle-api', 'DiaBrain <a@b.fr>', (async (
      _u: string,
      init: RequestInit,
    ) => {
      sent = { body: String(init.body), headers: init.headers as Record<string, string> };
      return new Response('{}', { status: 201 });
    }) as unknown as typeof fetch);
    await ok.send({ to: 'x@y.fr', template: 'verify-email', subject: 'S', text: 'T' });
    expect(JSON.parse(sent!.body)).toMatchObject({ to: [{ email: 'x@y.fr' }], subject: 'S' });
    expect(sent!.headers['api-key']).toBe('cle-api');
    const ko = new BrevoMailer(
      'k',
      'a@b.fr',
      (async () => new Response('', { status: 502 })) as unknown as typeof fetch,
    );
    await expect(
      ko.send({ to: 'x@y.fr', template: 'verify-email', subject: 'S', text: 'T' }),
    ).rejects.toThrow(/502/);
  });

  it('ClamAV : protocole INSTREAM', async () => {
    const server = createServer((socket) => {
      const chunks: Buffer[] = [];
      socket.on('data', (d) => {
        chunks.push(d);
        const all = Buffer.concat(chunks);
        if (all.subarray(-4).equals(Buffer.alloc(4))) {
          socket.end(all.includes('EICAR') ? 'stream: Eicar-Signature FOUND\0' : 'stream: OK\0');
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const scanner = new ClamAvScanner('127.0.0.1', port);
    expect(await scanner.scan(Buffer.from('%PDF-1.7 propre'))).toEqual({ clean: true });
    expect(await scanner.scan(Buffer.from('X5O EICAR test'))).toEqual({
      clean: false,
      signature: 'Eicar-Signature',
    });
    server.close();
    await expect(
      new ClamAvScanner('127.0.0.1', port, 1000).scan(Buffer.from('x')),
    ).rejects.toThrow();
  });
});
