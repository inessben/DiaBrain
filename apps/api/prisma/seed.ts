/**
 * Données de développement. Refuse de s'exécuter en production.
 * Le catalogue ci-dessous est FICTIF : les vraies références et compatibilités
 * devront venir de sources vérifiées (notices fabricants), avec leur référence.
 */
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/lib/crypto.js';

if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
  throw new Error('Seed interdit en production.');
}

const db = new PrismaClient();

async function main() {
  const sensor = await db.catalogItem.upsert({
    where: { brand_model: { brand: 'Exemple', model: 'Capteur X (fictif)' } },
    update: {},
    create: { brand: 'Exemple', model: 'Capteur X (fictif)', category: 'SENSOR' },
  });
  const pump = await db.catalogItem.upsert({
    where: { brand_model: { brand: 'Exemple', model: 'Pompe Y (fictive)' } },
    update: {},
    create: { brand: 'Exemple', model: 'Pompe Y (fictive)', category: 'PUMP_CONSUMABLE' },
  });
  await db.catalogCompatibility.upsert({
    where: { sourceId_targetId: { sourceId: sensor.id, targetId: pump.id } },
    update: {},
    create: {
      sourceId: sensor.id,
      targetId: pump.id,
      verifiedAt: new Date(),
      sourceRef: 'donnée fictive de développement',
    },
  });

  const email = 'demo@diabrain.local';
  const user = await db.user.upsert({
    where: { email },
    update: {},
    create: { email, passwordHash: await hashPassword('demo-diabrain-local'), plan: 'PLUS' },
  });
  if ((await db.profile.count({ where: { ownerId: user.id } })) === 0) {
    await db.profile.create({
      data: {
        ownerId: user.id,
        firstName: 'Démo',
        supplies: {
          create: [{ name: 'Capteurs', category: 'SENSOR', quantity: 3, lowStockThreshold: 2 }],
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
