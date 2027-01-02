import { createHash } from 'node:crypto';
import { IDEMPOTENCY_HEADER, IDEMPOTENCY_KEY_PATTERN } from '@diabrain/core';
import { Prisma } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { AppError, badRequest } from '../lib/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    idempotencyRecordId?: string;
  }
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TTL_MS = 24 * 3600_000;
/** Une requête restée « en cours » plus longtemps a été interrompue : on peut la reprendre. */
const STALE_MS = 2 * 60_000;

const requestHash = (req: FastifyRequest) =>
  createHash('sha256')
    .update(`${req.method} ${req.url}\n${req.body === undefined ? '' : JSON.stringify(req.body)}`)
    .digest('hex');

/**
 * Écritures rejouables : un client (file d'attente hors ligne, réseau mobile instable) qui
 * envoie l'en-tête `Idempotency-Key` peut renvoyer la même requête sans effet en double.
 *
 * - Première requête : exécutée, réponse (< 500) conservée 24 h pour ce compte et cette clé.
 * - Même clé, même requête : la réponse enregistrée est renvoyée (`idempotent-replayed`).
 * - Même clé, requête différente : 422 IDEMPOTENCY_KEY_REUSED.
 * - Même clé pendant l'exécution de la première : 409 REQUEST_IN_PROGRESS (réessayer).
 * - Réponse 5xx : rien n'est conservé, la requête pourra être rejouée.
 *
 * Réservé aux requêtes authentifiées (la clé est propre à chaque compte).
 */
export const idempotencyPlugin = fp(async (app: FastifyInstance) => {
  app.addHook('preHandler', async (req, reply) => {
    const key = req.headers[IDEMPOTENCY_HEADER];
    if (typeof key !== 'string' || !WRITE_METHODS.has(req.method)) return;
    if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
      throw badRequest('IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key : 8 à 128 caractères.');
    }
    let userId: string;
    try {
      userId = (await req.jwtVerify<{ sub: string }>()).sub;
    } catch {
      return; // La route décidera (401) ; rien à mémoriser sans compte.
    }
    const hash = requestHash(req);
    const now = new Date();
    try {
      const record = await app.db.idempotencyRecord.create({
        data: { userId, key, requestHash: hash, expiresAt: new Date(now.getTime() + TTL_MS) },
      });
      req.idempotencyRecordId = record.id;
      return;
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
    const existing = await app.db.idempotencyRecord.findUnique({
      where: { userId_key: { userId, key } },
    });
    if (!existing) throw new AppError(409, 'REQUEST_IN_PROGRESS', 'Requête en cours, réessayez.');
    if (existing.requestHash !== hash) {
      throw new AppError(
        422,
        'IDEMPOTENCY_KEY_REUSED',
        'Cette Idempotency-Key a déjà servi pour une autre requête.',
      );
    }
    if (existing.statusCode === null) {
      // Première exécution interrompue (processus arrêté) : on la reprend.
      const taken = await app.db.idempotencyRecord.updateMany({
        where: {
          id: existing.id,
          statusCode: null,
          createdAt: { lt: new Date(now.getTime() - STALE_MS) },
        },
        data: { createdAt: now },
      });
      if (taken.count === 0) {
        throw new AppError(409, 'REQUEST_IN_PROGRESS', 'Requête en cours, réessayez.');
      }
      req.idempotencyRecordId = existing.id;
      return;
    }
    reply.header('idempotent-replayed', 'true').status(existing.statusCode);
    if (existing.response === null) return reply.send();
    return reply.type('application/json; charset=utf-8').send(existing.response);
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const id = req.idempotencyRecordId;
    if (!id) return payload;
    req.idempotencyRecordId = undefined;
    if (reply.statusCode >= 500) {
      await app.db.idempotencyRecord.delete({ where: { id } }).catch(() => undefined);
      return payload;
    }
    // L'écriture est faite : ne pas pouvoir mémoriser la réponse ne doit pas la faire passer
    // pour un échec. La ligne disparaît aussi avec le compte, quand c'est lui qu'on supprime.
    await app.db.idempotencyRecord
      .updateMany({
        where: { id },
        data: {
          statusCode: reply.statusCode,
          response: typeof payload === 'string' ? payload : null,
        },
      })
      .catch((err: unknown) => req.log.error({ err }, 'réponse rejouable non mémorisée'));
    return payload;
  });
});
