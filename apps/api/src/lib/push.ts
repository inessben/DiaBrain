import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import type { PushPlatform } from '@diabrain/core';

/** Message envoyé au fournisseur push : texte générique, jamais de donnée de santé. */
export interface PushMessage {
  title: string;
  body: string;
  data: Record<string, string>;
}

export type PushResult =
  | { ok: true }
  /** permanent : jeton invalide ou expiré, l'appareil est désactivé. */
  | { ok: false; permanent: boolean; error: string };

export interface PushGateway {
  send(platform: PushPlatform, token: string, message: PushMessage): Promise<PushResult>;
}

/**
 * Services Web Push des navigateurs autorisés. Le point d'envoi est fourni par le
 * navigateur de l'utilisateur : l'API refuse tout autre hôte (pas de requête vers une
 * adresse arbitraire, interne notamment).
 */
const WEB_PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[\w-]+\.push\.apple\.com$/,
  /^web\.push\.apple\.com$/,
  /^[\w.-]+\.notify\.windows\.com$/,
];

export function isAllowedWebPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && WEB_PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

const fail = (error: string, permanent = false): PushResult => ({ ok: false, permanent, error });
const transientStatus = (status: number) => status === 429 || status >= 500;

/**
 * Expo Push (applications iOS et Android) : Expo relaie vers APNs et FCM.
 * Les accusés de réception différés (receipts) restent à exploiter pour détecter plus tôt
 * les jetons invalides ; l'erreur immédiate `DeviceNotRegistered` est déjà traitée.
 */
export class ExpoPushGateway {
  constructor(
    private readonly accessToken?: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(token: string, message: PushMessage): Promise<PushResult> {
    const res = await this.fetchFn('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(this.accessToken && { authorization: `Bearer ${this.accessToken}` }),
      },
      body: JSON.stringify({ to: token, ...message, sound: 'default', priority: 'high' }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return fail(`expo ${res.status}`, !transientStatus(res.status));
    const body = (await res.json()) as {
      data?: { status: string; message?: string; details?: { error?: string } };
    };
    if (body.data?.status === 'ok') return { ok: true };
    const code = body.data?.details?.error ?? 'unknown';
    return fail(`expo ${code}`, code === 'DeviceNotRegistered');
  }
}

/**
 * Web Push (PWA) avec authentification VAPID (RFC 8292), **sans contenu** : le navigateur
 * reçoit un signal, puis le service worker lit les notifications non lues sur l'API, avec
 * la session de l'utilisateur. Aucun texte ne transite donc par le service push du
 * navigateur, et aucun chiffrement de contenu (RFC 8291) n'est nécessaire.
 */
export class WebPushGateway {
  private readonly key: KeyObject;

  constructor(
    private readonly publicKey: string,
    privateKey: string,
    private readonly subject: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    const pub = Buffer.from(publicKey, 'base64url');
    if (pub.length !== 65 || pub[0] !== 0x04) throw new Error('VAPID_PUBLIC_KEY invalide.');
    this.key = createPrivateKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        d: privateKey,
        x: pub.subarray(1, 33).toString('base64url'),
        y: pub.subarray(33, 65).toString('base64url'),
      },
    });
  }

  /** Jeton VAPID (JWT ES256) pour l'origine du service push. */
  vapidToken(audience: string, now = Date.now()): string {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const input = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({
      aud: audience,
      exp: Math.floor(now / 1000) + 12 * 3600,
      sub: this.subject,
    })}`;
    const signature = sign('sha256', Buffer.from(input), {
      key: this.key,
      dsaEncoding: 'ieee-p1363',
    });
    return `${input}.${signature.toString('base64url')}`;
  }

  async send(subscriptionJson: string, message: PushMessage): Promise<PushResult> {
    const { endpoint } = JSON.parse(subscriptionJson) as { endpoint: string };
    if (!isAllowedWebPushEndpoint(endpoint)) return fail('web endpoint refusé', true);
    const res = await this.fetchFn(endpoint, {
      method: 'POST',
      headers: {
        ttl: '86400',
        urgency: message.data.kind === 'reminder' ? 'high' : 'normal',
        authorization: `vapid t=${this.vapidToken(new URL(endpoint).origin)}, k=${this.publicKey}`,
        'content-length': '0',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status >= 200 && res.status < 300) return { ok: true };
    // 404 / 410 : abonnement expiré ou résilié par l'utilisateur.
    return fail(`web ${res.status}`, res.status === 404 || res.status === 410);
  }
}

/** Aiguillage par plateforme ; une plateforme non configurée échoue sans relance utile. */
export class PushRouter implements PushGateway {
  constructor(
    private readonly expo: ExpoPushGateway,
    private readonly web: WebPushGateway | null,
  ) {}

  async send(platform: PushPlatform, token: string, message: PushMessage): Promise<PushResult> {
    try {
      if (platform === 'expo') return await this.expo.send(token, message);
      if (!this.web) return fail('web push non configuré');
      return await this.web.send(token, message);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  }
}

/** Tests : envois enregistrés, échecs simulables par jeton. */
export class MemoryPushGateway implements PushGateway {
  readonly sent: { platform: PushPlatform; token: string; message: PushMessage }[] = [];
  readonly failures = new Map<string, PushResult>();

  async send(platform: PushPlatform, token: string, message: PushMessage): Promise<PushResult> {
    const failure = this.failures.get(token);
    if (failure) return failure;
    this.sent.push({ platform, token, message });
    return { ok: true };
  }
}
