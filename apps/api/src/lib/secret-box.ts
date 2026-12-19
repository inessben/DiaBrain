import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Chiffrement applicatif des secrets stockés en base (jetons push, e-mails en attente qui
 * contiennent un lien de connexion) : AES-256-GCM, authentifié, une IV aléatoire par valeur.
 *
 * Trousseau de clés versionné : la première clé chiffre, toutes déchiffrent. Pour une
 * rotation, ajouter la nouvelle clé en tête, puis retirer l'ancienne une fois les valeurs
 * rechiffrées (`reseal`). Format : `v1.<kid>.<iv>.<tag>.<texte chiffré>` (base64url).
 */
export class SecretBox {
  private readonly keys: Map<string, Buffer>;
  private readonly activeKid: string;

  constructor(keys: readonly { kid: string; key: Buffer }[]) {
    if (keys.length === 0) throw new Error('SecretBox : aucune clé.');
    for (const { kid, key } of keys) {
      if (key.length !== 32) throw new Error(`SecretBox : la clé ${kid} doit faire 32 octets.`);
      if (!/^[\w-]{1,16}$/.test(kid)) throw new Error(`SecretBox : identifiant de clé invalide.`);
    }
    this.keys = new Map(keys.map(({ kid, key }) => [kid, key]));
    this.activeKid = keys[0]!.kid;
  }

  /**
   * `DATA_ENCRYPTION_KEYS` : « kid:clé_base64url,kid2:… ». Absent hors production : clé
   * dérivée (HKDF) d'un secret de l'application, pour que le développement fonctionne.
   */
  static fromConfig(config: string | undefined, fallbackSecret: string): SecretBox {
    if (!config) {
      const key = Buffer.from(hkdfSync('sha256', fallbackSecret, 'diabrain', 'secret-box', 32));
      return new SecretBox([{ kid: 'dev', key }]);
    }
    return new SecretBox(
      config.split(',').map((entry) => {
        const [kid, key] = entry.trim().split(':');
        if (!kid || !key) throw new Error('DATA_ENCRYPTION_KEYS : format « kid:clé,… » attendu.');
        return { kid, key: Buffer.from(key, 'base64url') };
      }),
    );
  }

  seal(plaintext: string, context = ''): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys.get(this.activeKid)!, iv);
    // Contexte (ex. « push-device ») lié au chiffré : une valeur ne peut pas être déplacée
    // d'une colonne à une autre.
    cipher.setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return ['v1', this.activeKid, iv, cipher.getAuthTag(), data]
      .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
      .join('.');
  }

  open(sealed: string, context = ''): string {
    const [version, kid, iv, tag, data] = sealed.split('.');
    if (version !== 'v1' || !kid || !iv || !tag || data === undefined) {
      throw new Error('SecretBox : valeur illisible.');
    }
    const key = this.keys.get(kid);
    if (!key) throw new Error(`SecretBox : clé ${kid} absente du trousseau.`);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  /** Vrai si la valeur n'est pas chiffrée avec la clé active (à rechiffrer). */
  needsReseal(sealed: string): boolean {
    return sealed.split('.')[1] !== this.activeKid;
  }

  reseal(sealed: string, context = ''): string {
    return this.needsReseal(sealed) ? this.seal(this.open(sealed, context), context) : sealed;
  }
}
