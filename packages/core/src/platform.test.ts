import { describe, expect, it } from 'vitest';
import {
  detectFileType,
  isRetryableStatus,
  pdfHasActiveContent,
  pushDeviceSchema,
  retryDelayMs,
  syncQuerySchema,
} from './index.js';

const bytes = (...b: number[]) => new Uint8Array(b);
const text = (s: string) => new TextEncoder().encode(s);

describe('fichiers : type réel par signature', () => {
  it('reconnaît les formats DiaVault', () => {
    expect(detectFileType(text('%PDF-1.7\n'))).toBe('application/pdf');
    expect(detectFileType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(detectFileType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(detectFileType(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(detectFileType(text('\0\0\0\x18ftypheic'))).toBe('image/heic');
  });

  it('refuse un exécutable ou un format inconnu, quelle que soit l’extension', () => {
    expect(detectFileType(text('MZ\x90\0'))).toBeNull();
    expect(detectFileType(text('<html>'))).toBeNull();
    expect(detectFileType(new Uint8Array())).toBeNull();
  });

  it('détecte le contenu actif d’un PDF', () => {
    expect(pdfHasActiveContent(text('%PDF-1.7 << /S /JavaScript /JS (app.alert(1)) >>'))).toBe(
      true,
    );
    expect(pdfHasActiveContent(text('%PDF-1.7 << /Type /EmbeddedFile >>'))).toBe(true);
    expect(pdfHasActiveContent(text('%PDF-1.7 << /Type /Page /JSONData >>'))).toBe(false);
  });
});

describe('fiabilité : relances', () => {
  it('délai exponentiel, plafonné, avec une part aléatoire bornée', () => {
    const mid = () => 0.5;
    expect(retryDelayMs(1, { random: mid })).toBe(22_500);
    expect(retryDelayMs(2, { random: mid })).toBe(45_000);
    expect(retryDelayMs(50, { random: () => 1 })).toBe(6 * 3600_000);
    for (let i = 1; i < 10; i++) {
      const d = retryDelayMs(i);
      expect(d).toBeGreaterThanOrEqual((30_000 * 2 ** (i - 1)) / 2 - 1);
    }
  });

  it('ne relance que les erreurs temporaires', () => {
    expect([408, 429, 500, 503].every(isRetryableStatus)).toBe(true);
    expect([400, 401, 402, 403, 404, 409, 422].some(isRetryableStatus)).toBe(false);
  });
});

describe('schémas de synchronisation et de notifications', () => {
  it('valide les appareils push', () => {
    expect(
      pushDeviceSchema.safeParse({ platform: 'expo', token: 'ExponentPushToken[abc-123]' }).success,
    ).toBe(true);
    expect(pushDeviceSchema.safeParse({ platform: 'expo', token: 'nimporte' }).success).toBe(false);
    expect(
      pushDeviceSchema.safeParse({
        platform: 'web',
        subscription: { endpoint: 'http://fcm.googleapis.com/x', keys: { p256dh: 'a', auth: 'b' } },
      }).success,
    ).toBe(false);
  });

  it('borne la pagination de synchronisation', () => {
    expect(syncQuerySchema.parse({})).toEqual({ limit: 500 });
    expect(syncQuerySchema.safeParse({ limit: '5000' }).success).toBe(false);
  });
});
