import type { FastifyBaseLogger } from 'fastify';

/**
 * E-mails transactionnels (vérification d'adresse, mot de passe, invitations).
 * Aucun contenu de santé : un e-mail ne dit jamais plus que « vous avez une invitation ».
 */
export interface MailMessage {
  to: string;
  /** Modèle, pour les journaux et les tests (le sujet peut changer). */
  template:
    | 'verify-email'
    | 'reset-password'
    | 'password-changed'
    | 'circle-invitation'
    | 'relation-invitation'
    | 'profile-transfer'
    | 'account-inactive';
  subject: string;
  text: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
  /** Envoi sans mise en file : échoue si le fournisseur ne prend pas le message. */
  sendNow?(message: MailMessage): Promise<void>;
}

/** Tests : boîte d'envoi lisible. */
export class MemoryMailer implements Mailer {
  readonly outbox: MailMessage[] = [];

  async send(message: MailMessage) {
    this.outbox.push(message);
  }

  /** Dernier message d'un modèle reçu par une adresse. */
  last(to: string, template: MailMessage['template']) {
    return this.outbox.filter((m) => m.to === to && m.template === template).at(-1);
  }
}

/**
 * Développement : le message est journalisé. En production, seuls le destinataire et le
 * modèle le sont : un lien de connexion ou de réinitialisation ne doit jamais finir dans
 * les journaux. Un fournisseur d'envoi réel se branche en implémentant `Mailer`.
 */
export class LogMailer implements Mailer {
  constructor(
    private readonly log: FastifyBaseLogger,
    private readonly revealContent: boolean,
  ) {}

  async send(message: MailMessage) {
    this.log.info(
      this.revealContent
        ? { mail: message }
        : { mail: { to: message.to, template: message.template } },
      'e-mail transactionnel',
    );
  }
}

/** Extrait le jeton d'un lien d'e-mail (`…?token=…`). */
export function tokenFromMail(message: MailMessage | undefined): string | undefined {
  return message?.text.match(/[?&]token=([\w-]+)/)?.[1];
}

/** « Nom <adresse> » → { name, email }. */
export function parseSender(from: string): { name?: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || undefined, email: m[2]! } : { email: from.trim() };
}

/**
 * Brevo (ex-Sendinblue, hébergé dans l'UE) : API d'envoi transactionnel.
 * Une erreur HTTP lève une exception : `ReliableMailer` met alors le message en file.
 */
export class BrevoMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(message: MailMessage) {
    const res = await this.fetchFn('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': this.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: parseSender(this.from),
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: message.text,
        tags: [message.template],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`brevo ${res.status}`);
  }
}
