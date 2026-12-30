import {
  idSchema,
  localRemindersSchema,
  notificationListSchema,
  notificationPreferencesSchema,
  pushDeviceSchema,
} from '@diabrain/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const idParams = z.object({ id: idSchema });

/** Boîte de réception, préférences et appareils push du compte connecté. */
export async function notificationRoutes(app: FastifyInstance) {
  const { notifications } = app.services;
  app.addHook('preHandler', app.authenticate);

  app.get('/notifications', async (req) =>
    notifications.list(req.user.sub, notificationListSchema.parse(req.query)),
  );

  app.post('/notifications/:id/read', async (req, reply) => {
    await notifications.markRead(req.user.sub, idParams.parse(req.params).id);
    reply.status(204);
  });

  app.post('/notifications/read-all', async (req) => notifications.markAllRead(req.user.sub));

  app.get('/me/notifications/preferences', async (req) => notifications.preferences(req.user.sub));

  app.put('/me/notifications/preferences', async (req) =>
    notifications.setPreferences(req.user.sub, notificationPreferencesSchema.parse(req.body)),
  );

  app.get('/me/push-devices', async (req) => ({
    devices: await notifications.listDevices(req.user.sub),
  }));

  // Clé publique VAPID : le client web en a besoin pour s'abonner (PushManager.subscribe).
  app.get('/me/push-devices/web-config', async () => ({
    vapidPublicKey: app.env.VAPID_PUBLIC_KEY ?? null,
  }));

  app.post('/me/push-devices', async (req, reply) => {
    reply.status(201);
    return notifications.registerDevice(
      req.user.sub,
      pushDeviceSchema.parse(req.body),
      req.user.sid,
    );
  });

  app.put('/me/push-devices/:id/local-reminders', async (req, reply) => {
    await notifications.setLocalReminders(
      req.user.sub,
      idParams.parse(req.params).id,
      localRemindersSchema.parse(req.body),
    );
    reply.status(204);
  });

  app.delete('/me/push-devices/:id', async (req, reply) => {
    await notifications.removeDevice(req.user.sub, idParams.parse(req.params).id);
    reply.status(204);
  });
}
