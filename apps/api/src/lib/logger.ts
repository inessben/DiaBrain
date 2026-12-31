import type { FastifyRequest } from 'fastify';
import type { Env } from '../config/env.js';

/** Journal minimal attendu par les services (compatible pino / Fastify). */
export interface Logger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };

/** Le jeton d'un lien d'urgence suffit à ouvrir la carte d'une personne, sans connexion. */
const maskTokens = (url: string) => url.replace(/(\/emergency\/+)[^/?#]+/gi, '$1[masqué]');

/** Journal HTTP : jamais de donnée de santé, d'identification ni de secret. */
export function httpLoggerOptions(env: Env) {
  return {
    level: env.LOG_LEVEL,
    base: { env: env.APP_ENV },
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      censor: '[masqué]',
    },
    serializers: {
      // Mêmes champs que Fastify par défaut, adresse masquée.
      req: (req: FastifyRequest) => ({
        method: req.method,
        url: maskTokens(req.url),
        host: req.host,
        remoteAddress: req.ip,
        remotePort: req.socket?.remotePort,
      }),
    },
  };
}
