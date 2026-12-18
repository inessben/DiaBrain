/**
 * Données de développement. Refuse de s'exécuter en production.
 * Le catalogue matériel n'est pas fictif : il est importé depuis catalog/catalog.json,
 * où chaque fait cite sa source (pnpm catalog:import le met à jour seul).
 */
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/lib/crypto.js';
import { importCatalog } from '../src/services/catalog-import.js';

if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
  throw new Error('Seed interdit en production.');
}

const db = new PrismaClient();

async function main() {
  const catalog = JSON.parse(
    await readFile(new URL('../catalog/catalog.json', import.meta.url), 'utf8'),
  );
  await importCatalog(db, catalog);

  const email = 'demo@diabrain.local';
  const user = await db.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      passwordHash: await hashPassword('demo-diabrain-local'),
      plan: 'PLUS',
      country: 'FR',
    },
  });
  if ((await db.profile.count({ where: { ownerId: user.id } })) === 0) {
    await db.profile.create({
      data: {
        ownerId: user.id,
        firstName: 'Démo',
        supplies: {
          create: [
            {
              name: 'Capteurs',
              category: 'SENSOR',
              quantity: 3,
              lowStockThreshold: 2,
              catalogItemId: 'dexcom-g7',
            },
          ],
        },
        devices: {
          create: [
            {
              catalogItemId: 'omnipod-5',
              kind: 'PATCH_PUMP',
              brand: 'Omnipod',
              model: 'Omnipod 5',
            },
            { catalogItemId: 'dexcom-g7', kind: 'CGM_SENSOR', brand: 'Dexcom', model: 'G7' },
          ],
        },
        bags: {
          create: [
            {
              name: 'Sac du quotidien',
              activity: 'DAILY',
              items: { create: [{ label: 'Kit resucrage' }] },
            },
          ],
        },
      },
    });
  }
  console.log(`Seed terminé. Compte de démo : ${email} / demo-diabrain-local`);
}

main().finally(() => db.$disconnect());
