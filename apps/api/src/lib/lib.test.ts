import { describe, expect, it } from 'vitest';
import { supplyItemSchema } from '@diabrain/core';
import { hashPassword, verifyPassword } from './crypto.js';
import { fromDb, toDb } from './enums.js';
import { parsePatch } from './validation.js';

describe('mots de passe', () => {
  it('ne stocke qu’une empreinte salée et vérifie correctement', async () => {
    const a = await hashPassword('un mot de passe long');
    const b = await hashPassword('un mot de passe long');
    expect(a).not.toContain('un mot de passe long');
    expect(a).not.toBe(b);
    expect(await verifyPassword('un mot de passe long', a)).toBe(true);
    expect(await verifyPassword('autre chose', a)).toBe(false);
    expect(await verifyPassword('x', 'format-invalide')).toBe(false);
  });
});

describe('énumérations', () => {
  it('convertit entre le format API et Prisma', () => {
    expect(toDb('pump-consumable')).toBe('PUMP_CONSUMABLE');
    expect(fromDb('NIGHT_OUT')).toBe('night-out');
  });
});

describe('mises à jour partielles', () => {
  it('ne renvoie que les champs envoyés (pas de valeur par défaut injectée)', () => {
    expect(parsePatch(supplyItemSchema, { quantity: 4 })).toEqual({ quantity: 4 });
  });

  it('null efface un champ facultatif, mais reste refusé pour un champ obligatoire', () => {
    expect(parsePatch(supplyItemSchema, { expiresAt: null })).toEqual({ expiresAt: null });
    expect(() => parsePatch(supplyItemSchema, { name: null })).toThrow();
    expect(() => parsePatch(supplyItemSchema, { lowStockThreshold: null })).toThrow();
  });
});
