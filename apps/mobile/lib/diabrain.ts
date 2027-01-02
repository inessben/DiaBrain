import { DiaBrain, type State } from '@diabrain/client';
import * as Network from 'expo-network';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { createMobilePlatform, network } from './platform';

export const client = new DiaBrain(createMobilePlatform());

export const useDiaBrain = (): State =>
  useSyncExternalStore(client.subscribe, client.getState, client.getState);

const REFRESH_MS = 60_000;

function tick() {
  if (AppState.currentState !== 'active') return;
  client.refresh();
  if (client.getState().status === 'ready') void client.sync();
}

/** Charge la copie locale, puis synchronise : au premier plan, au retour du réseau, chaque minute. */
export function startClient(): () => void {
  const connection = Network.addNetworkStateListener((state) => {
    const online = state.isConnected !== false;
    const changed = online !== network.online;
    network.online = online;
    if (changed) tick();
  });
  const foreground = AppState.addEventListener('change', tick);
  const timer = setInterval(tick, REFRESH_MS);
  void Network.getNetworkStateAsync()
    .then((state) => (network.online = state.isConnected !== false))
    .catch(() => undefined)
    .then(() => client.load())
    .then(tick);
  return () => {
    connection.remove();
    foreground.remove();
    clearInterval(timer);
  };
}

/** Les erreurs du système (`TypeError`…) sont techniques et en anglais : jamais affichées. */
const WRITTEN_FOR_PEOPLE = ['Error', 'ApiError', 'NetworkError', 'SessionExpiredError'];
export const errorText = (err: unknown) =>
  err instanceof Error && WRITTEN_FOR_PEOPLE.includes(err.name) && err.message
    ? err.message
    : "Cela n'a pas fonctionné. Réessayez dans un instant.";

/** Jour choisi sur le téléphone, stocké à minuit UTC comme sur le web. */
export const toIsoDay = (day: Date) =>
  new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())).toISOString();

export function fromIsoDay(iso: string): Date {
  const d = new Date(iso);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
