import { connect } from 'node:net';

export type ScanVerdict = { clean: true } | { clean: false; signature: string };

/** Analyse antivirus d'un fichier avant qu'il soit consultable (DiaVault). */
export interface FileScanner {
  readonly name: string;
  scan(content: Buffer): Promise<ScanVerdict>;
}

/** Développement et tests : aucun antivirus (refusé en production par la configuration). */
export const noScanner: FileScanner = { name: 'none', scan: async () => ({ clean: true }) };

/**
 * ClamAV (démon clamd, protocole INSTREAM) : le fichier est envoyé par morceaux sur la
 * connexion, jamais écrit sur disque. Une erreur (démon indisponible, délai) lève une
 * exception : le document reste en attente et sera relancé, jamais accepté par défaut.
 */
export class ClamAvScanner implements FileScanner {
  readonly name = 'clamav';

  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 30_000,
  ) {}

  scan(content: Buffer): Promise<ScanVerdict> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host: this.host, port: this.port });
      const chunks: Buffer[] = [];
      socket.setTimeout(this.timeoutMs, () => socket.destroy(new Error('clamd : délai dépassé')));
      socket.on('error', reject);
      socket.on('data', (d) => chunks.push(d));
      socket.on('end', () => {
        const reply = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim();
        if (/:\s*OK$/.test(reply)) return resolve({ clean: true });
        const found = reply.match(/:\s*(.+)\s+FOUND$/);
        if (found) return resolve({ clean: false, signature: found[1]! });
        reject(new Error(`clamd : réponse inattendue (${reply.slice(0, 100)})`));
      });
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        const CHUNK = 64 * 1024;
        for (let i = 0; i < content.length; i += CHUNK) {
          const part = content.subarray(i, i + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.length);
          socket.write(size);
          socket.write(part);
        }
        socket.end(Buffer.alloc(4));
      });
    });
  }
}
