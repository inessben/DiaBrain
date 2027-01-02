/// <reference lib="webworker" />
import { DiaBrain, type AppNotification } from '@diabrain/client';
import { PUSH_TEXT, type NotificationCategory } from '@diabrain/core';
import { APP_ROUTES } from '../lib/routes';
import { createWebPlatform, deviceSettings } from '../lib/platform';

/**
 * Service worker de la PWA : écrans disponibles hors connexion, envoi des modifications en
 * attente quand le réseau revient (Background Sync), notifications push.
 * Compilé par `scripts/build-sw.mjs` ; BUILD_ID change à chaque compilation.
 */
declare const self: ServiceWorkerGlobalScope;
declare const BUILD_ID: string;

const PAGES = `diabrain-pages-${BUILD_ID}`;
const ASSETS = `diabrain-assets-${BUILD_ID}`;
const NAVIGATION_TIMEOUT_MS = 2_000;

/** Fichiers cités dans un HTML ou un CSS. Une parenthèse ouverte appartient au nom du dossier. */
const STATIC_FILE = /\/_next\/static\/(?:[^"'\\\s()]|\([^)"'\\\s]*\))+/g;

async function cacheFiles(source: string): Promise<void> {
  const cache = await caches.open(ASSETS);
  await Promise.all(
    [...new Set(source.match(STATIC_FILE) ?? [])].map(async (url) => {
      if (await cache.match(url)) return;
      await cache.add(url);
      // Les polices ne sont citées que dans la feuille de style.
      if (url.endsWith('.css')) await cacheFiles(await (await cache.match(url))!.text());
    }),
  );
}

async function cachePage(path: string): Promise<void> {
  const response = await fetch(path, { cache: 'reload' });
  if (!response.ok) throw new Error(`${path} : ${response.status}`);
  const html = await response.clone().text();
  await (await caches.open(PAGES)).put(path, response);
  await cacheFiles(html);
}

self.addEventListener('install', (event) => {
  // Sans attendre la fermeture des onglets : sinon l'ancienne version resterait en place et
  // ressortirait ses pages périmées dès que le réseau est lent.
  event.waitUntil(Promise.all(APP_ROUTES.map(cachePage)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('diabrain-') && key !== PAGES && key !== ASSETS)
          await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

/** Réseau d'abord, copie si le réseau tarde ou manque. */
async function navigate(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  const cached = await caches.match(path, { cacheName: PAGES });
  const network = fetch(request);
  if (!cached) {
    return network.catch(
      async () => (await caches.match('/mon-espace', { cacheName: PAGES })) ?? Response.error(),
    );
  }
  const timeout = new Promise<Response>((resolve) =>
    setTimeout(() => resolve(cached), NAVIGATION_TIMEOUT_MS),
  );
  return Promise.race([network.then((r) => (r.status >= 500 ? cached : r)), timeout]).catch(
    () => cached,
  );
}

async function asset(request: Request): Promise<Response> {
  const cached = await caches.match(request, { cacheName: ASSETS });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await (await caches.open(ASSETS)).put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // L'API n'est jamais mise en cache ici : ses données vivent dans IndexedDB.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') event.respondWith(navigate(request));
  else if (url.pathname.startsWith('/_next/static/')) event.respondWith(asset(request));
});

// --- Envoi différé ---

self.addEventListener('sync', ((event: ExtendableEvent & { tag: string }) => {
  if (event.tag !== 'diabrain-outbox') return;
  event.waitUntil(
    (async () => {
      const client = createClient();
      await client.sync();
      // Une erreur demande au navigateur de réessayer plus tard.
      if (client.getState().problem) throw new Error('synchronisation incomplète');
    })(),
  );
}) as EventListener);

function createClient() {
  const channel = new BroadcastChannel('diabrain');
  return new DiaBrain(createWebPlatform(() => channel.postMessage('changed')));
}

// --- Notifications ---

const GENERIC = { title: 'DiaBrain', body: 'Vous avez une nouvelle notification.' };

/** Le signal push est vide : le contenu est lu sur l'API avec la session de l'utilisateur. */
async function showUnread(): Promise<void> {
  let unread: AppNotification[] = [];
  try {
    const { notifications } = await createClient().api.request<{
      notifications: AppNotification[];
    }>('GET', '/v1/notifications?unread=true&limit=5');
    const last = (await deviceSettings.get('push-last')) ?? '';
    unread = notifications.filter((n) => n.createdAt > last).slice(0, 3);
    if (unread[0]) await deviceSettings.set('push-last', unread[0].createdAt);
  } catch {
    // Session expirée ou réseau coupé : notification générique ci-dessous.
  }
  if (unread.length === 0) {
    // Le navigateur exige qu'un signal push affiche toujours quelque chose.
    await self.registration.showNotification(GENERIC.title, {
      body: GENERIC.body,
      tag: 'diabrain',
      icon: '/icon-192.png',
      data: { url: '/notifications' },
    });
    return;
  }
  const detailed = (await deviceSettings.get('show-details')) === 'true';
  for (const n of unread.reverse()) {
    const text = PUSH_TEXT[n.category as NotificationCategory] ?? GENERIC;
    const options: NotificationOptions & { renotify: boolean } = {
      body: detailed ? (n.body ?? '') : text.body,
      // Sans le détail, les textes sont identiques : un seul bandeau par catégorie.
      tag: detailed ? n.id : `diabrain-${n.category}`,
      renotify: true,
      icon: '/icon-192.png',
      data: { url: '/notifications' },
    };
    await self.registration.showNotification(detailed ? n.title : text.title, options);
  }
}

self.addEventListener('push', (event) => event.waitUntil(showUnread()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url } = event.notification.data as { url: string };
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows[0];
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      return open.navigate(url);
    })(),
  );
});
