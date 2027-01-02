'use client';

import { DiaBrain, type State } from '@diabrain/client';
import { useSyncExternalStore } from 'react';
import { CHANNEL, createWebPlatform } from './platform';

let channel: BroadcastChannel | undefined;

export const client = new DiaBrain(createWebPlatform(() => channel?.postMessage('changed')));

const serverState = client.getState();

export const useDiaBrain = (): State =>
  useSyncExternalStore(client.subscribe, client.getState, () => serverState);

/** Indice lu avant le premier affichage (layout.tsx) pour ne pas montrer la présentation. */
function markSession() {
  const { status } = client.getState();
  if (status === 'loading') return;
  const known = status === 'signed-out' ? null : status;
  try {
    if (known) localStorage.setItem('diabrain-session', known);
    else localStorage.removeItem('diabrain-session');
  } catch {
    // Stockage indisponible : la présentation peut apparaître un instant.
  }
  if (known) document.documentElement.dataset.session = known;
  else delete document.documentElement.dataset.session;
}

const REFRESH_MS = 60_000;

/** Démarre le client et synchronise : au retour du réseau, de l'onglet, et chaque minute. */
export function startClient(): () => void {
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => void client.reload();
  const unsubscribe = client.subscribe(markSession);
  const tick = () => {
    if (document.visibilityState !== 'visible') return;
    client.refresh();
    if (client.getState().status === 'ready') void client.sync();
  };
  const offline = () => client.getState().status === 'ready' && void client.sync();
  window.addEventListener('online', tick);
  window.addEventListener('offline', offline);
  document.addEventListener('visibilitychange', tick);
  const timer = setInterval(tick, REFRESH_MS);
  void client.load().then(tick);
  return () => {
    window.removeEventListener('online', tick);
    window.removeEventListener('offline', offline);
    document.removeEventListener('visibilitychange', tick);
    clearInterval(timer);
    unsubscribe();
    channel?.close();
    channel = undefined;
  };
}

/** Les erreurs du navigateur (`TypeError`…) sont techniques et en anglais : jamais affichées. */
const WRITTEN_FOR_PEOPLE = ['Error', 'ApiError', 'NetworkError', 'SessionExpiredError'];
export const errorText = (err: unknown) =>
  err instanceof Error && WRITTEN_FOR_PEOPLE.includes(err.name) && err.message
    ? err.message
    : "Cela n'a pas fonctionné. Réessayez dans un instant.";

export const toIsoDay = (value: string) => (value ? `${value}T00:00:00.000Z` : undefined);
export const fromIsoDay = (iso: string | null | undefined) => iso?.slice(0, 10) ?? '';

/** Valeur d'un champ `datetime-local`, dans le fuseau de l'appareil. */
export function toLocalInput(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
