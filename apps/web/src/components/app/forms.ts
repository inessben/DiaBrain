import type { EmergencyCard } from '@diabrain/client';
import type { EmergencyCardInput } from '@diabrain/core';
import { optional, text } from './ui';

const lines = (value: string) =>
  value
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export const CONTACT_SLOTS = [0, 1, 2] as const;

/** Formulaire de la carte d'urgence vers l'API. Les contacts sans numéro sont ignorés. */
export function readCard(data: FormData, current?: EmergencyCard): EmergencyCardInput {
  const contacts = CONTACT_SLOTS.map((i) => ({
    name: text(data, `contact-name-${i}`),
    relationship: optional(data, `contact-relationship-${i}`),
    phone: text(data, `contact-phone-${i}`),
  })).filter((c) => c.name && c.phone);
  return {
    displayName: text(data, 'displayName'),
    condition: 'Diabète de type 1',
    allergies: lines(text(data, 'allergies')),
    equipment: lines(text(data, 'equipment')),
    contacts: [
      ...contacts,
      // Au-delà des champs affichés, les contacts déjà enregistrés sont conservés.
      ...(current?.contacts.slice(CONTACT_SLOTS.length) ?? []).map((c) => ({
        name: c.name,
        phone: c.phone,
        relationship: c.relationship ?? undefined,
      })),
    ],
    instructions: optional(data, 'instructions'),
  };
}
