import { Prisma } from '@prisma/client';
import type { FastifyError, FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { ZodError } from 'zod';
import { isInvalidTextError, isTransientDbError } from '../lib/db.js';
import { AppError } from '../lib/errors.js';

const CLIENT_ERRORS: Record<number, string> = {
  413: 'Contenu trop volumineux.',
  429: 'Trop de demandes en peu de temps. Réessayez dans une minute.',
};

/**
 * Format d'erreur unique : { error: { code, message, issues?, details? } }.
 * Jamais de pile d'appels ni de détail interne dans la réponse.
 */
export const errorPlugin = fp(async (app: FastifyInstance) => {
  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details && { details: err.details }),
        },
      });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Données invalides.',
          issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
    }
    if (isTransientDbError(err)) {
      // Distinct d'une erreur du code : les clients réessaient, la supervision voit la base.
      req.log.error({ err }, 'base de données indisponible');
      return reply
        .status(503)
        .header('retry-after', '5')
        .send({
          error: {
            code: 'UNAVAILABLE',
            message: 'Service momentanément indisponible. Réessayez dans quelques instants.',
          },
        });
    }
    if (isInvalidTextError(err)) {
      return reply.status(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Le texte contient un caractère invalide.' },
      });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2025') {
        return reply
          .status(404)
          .send({ error: { code: 'NOT_FOUND', message: 'Ressource introuvable.' } });
      }
      if (err.code === 'P2002') {
        return reply
          .status(409)
          .send({ error: { code: 'CONFLICT', message: 'Cet élément existe déjà.' } });
      }
    }
    const status = 'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : 500;
    if (status < 500) {
      // Erreurs Fastify (JSON mal formé, limite de débit, corps trop gros…).
      // Leur message est technique et en anglais, alors que les applications l'affichent.
      const code = 'code' in err && typeof err.code === 'string' ? err.code : 'BAD_REQUEST';
      const message = CLIENT_ERRORS[status] ?? 'Requête invalide.';
      req.log.info({ err }, 'requête refusée');
      return reply.status(status).send({ error: { code, message } });
    }
    req.log.error({ err }, 'erreur non gérée');
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Erreur interne.' } });
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Route introuvable.' } }),
  );
});
