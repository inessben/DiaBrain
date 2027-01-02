import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Env } from '../config/env.js';
import { errorPlugin } from '../plugins/errors.js';
import { httpLoggerOptions } from './logger.js';

const TOKEN = 'k7jwOxLs3CRu2LfwmeKj6GZk8E_Z33oyDq0IAZURlk3';

describe('journal HTTP', () => {
  async function logOf(url: string) {
    const lines: string[] = [];
    const app = Fastify({
      logger: {
        ...httpLoggerOptions({ LOG_LEVEL: 'trace', APP_ENV: 'test' } as Env),
        stream: { write: (line: string) => void lines.push(line) },
      },
    });
    await app.register(errorPlugin);
    app.get('/v1/emergency/:token', async () => ({ ok: true }));
    const res = await app.inject({ url, headers: { authorization: 'Bearer secret-jwt' } });
    await app.close();
    return { status: res.statusCode, log: lines.join('') };
  }

  it('masque le jeton d’un lien d’urgence, garde le reste de l’adresse', async () => {
    const { status, log } = await logOf(`/v1/emergency/${TOKEN}?source=qr`);
    expect(status).toBe(200);
    expect(log).toContain('/v1/emergency/[masqué]?source=qr');
    expect(log).not.toContain(TOKEN);
    expect(log).not.toContain('secret-jwt');
  });

  it.each([
    ['barre finale', `/v1/emergency/${TOKEN}/`],
    ['double barre', `/v1/emergency//${TOKEN}`],
    ['route inconnue', `/emergency/${TOKEN}`],
  ])('masque aussi : %s', async (_cas, url) => {
    const { log } = await logOf(url);
    expect(log).toContain('[masqué]');
    expect(log).not.toContain(TOKEN);
  });

  it('ne journalise pas une adresse mal formée', async () => {
    expect((await logOf(`/v1/emergency/${TOKEN}%`)).log).not.toContain(TOKEN);
  });

  it('laisse les autres adresses lisibles', async () => {
    expect((await logOf('/v1/profiles/abc/emergency-card')).log).toContain(
      '/v1/profiles/abc/emergency-card',
    );
  });
});
