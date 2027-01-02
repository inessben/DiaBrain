'use client';

import {
  BAG_ACTIVITIES,
  REMINDER_KINDS,
  SUPPLY_CATEGORIES,
  expiryStatus,
  getFeature,
} from '@diabrain/core';
import {
  ACTIVITY_LABELS,
  DOCUMENT_LABELS,
  EXPIRY_LABELS,
  LEVEL_LABELS,
  REMINDER_LABELS,
  REPEAT_OPTIONS,
  SUPPLY_LABELS,
  actionsFor,
  agenda,
  firstSteps,
  formatDay,
  formatMoment,
  listOf,
  planTrip,
  repeatLabel,
  type Bag,
  type EmergencyCard,
  type Reminder,
  type Supply,
  type Trip,
} from '@diabrain/client';
import Link from 'next/link';
import { useState } from 'react';
import { Icon } from '@/components/icons';
import { Progress } from '@/components/progress';
import { client, fromIsoDay, toIsoDay, toLocalInput } from '@/lib/diabrain';
import type { ScreenId } from '@/lib/routes';
import { CONTACT_SLOTS, readCard } from './forms';
import { Screen, type ScreenProps } from './shell';
import {
  ActionButton,
  CheckField,
  DeleteButton,
  Empty,
  Field,
  Form,
  SelectField,
  integer,
  optional,
  options,
  text,
} from './ui';

export function ModuleScreen({ id }: { id: ScreenId }) {
  const Body = BODIES[id];
  return (
    <Screen feature={id} title={getFeature(id).name}>
      {(props) => <Body key={props.profileId} {...props} />}
    </Screen>
  );
}

function AddPanel({
  label,
  children,
}: {
  label: string;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" className="button button--primary" onClick={() => setOpen(true)}>
        <Icon name="plus" />
        {label}
      </button>
    );
  }
  return (
    <section className="panel" aria-label={label}>
      {children(() => setOpen(false))}
    </section>
  );
}

// --- Mon espace ---

const PRIORITY_LABELS = { urgent: 'Urgent', soon: 'Bientôt', info: 'À prévoir' } as const;

function FirstSteps({ state, profileId }: Pick<ScreenProps, 'state' | 'profileId'>) {
  const steps = firstSteps(state, profileId);
  const open = steps.filter((s) => !s.done);
  // Un proche en lecture seule n'a rien à préparer.
  const allowed = steps.every((s) => !s.feature || client.canWrite(profileId, s.feature));
  if (open.length === 0 || !allowed) return null;
  const done = steps.length - open.length;
  return (
    <section className="panel" aria-labelledby="titre-premiers-pas">
      <h2 id="titre-premiers-pas" className="panel__title">
        Premiers pas
      </h2>
      <Progress done={done} total={steps.length} label="Premiers pas">
        {done} {done > 1 ? 'étapes faites' : 'étape faite'} sur {steps.length}
      </Progress>
      <ul className="steps">
        {steps.map((s) => (
          <li key={s.label} className="step">
            <Icon name={s.done ? 'done' : 'todo'} />
            {s.done || !s.feature ? (
              <span className="muted">
                {s.label}
                <span className="visually-hidden">, fait</span>
              </span>
            ) : (
              <Link href={getFeature(s.feature).path} className="text-link">
                {s.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function MyBrain({ state, profileId }: ScreenProps) {
  const now = new Date();
  const actions = actionsFor(state, profileId, now);
  const next = agenda(state, profileId, now, { days: 7, limit: 8 }).filter((a) => !a.overdue);
  return (
    <>
      <FirstSteps state={state} profileId={profileId} />
      <div className="columns">
        <section aria-labelledby="titre-a-faire">
          <h2 id="titre-a-faire" className="screen__subtitle">
            À faire maintenant
          </h2>
          {actions.length === 0 ? (
            <Empty title="Rien à faire.">Stocks, sacs, documents et rappels sont en ordre.</Empty>
          ) : (
            <ul className="rows">
              {actions.map((a) => (
                <li key={a.id}>
                  <Link href={getFeature(a.feature).path} className="row row--link">
                    <span className="row__name">{a.title}</span>
                    <span className={`tag tag--${a.priority}`}>{PRIORITY_LABELS[a.priority]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="titre-agenda">
          <h2 id="titre-agenda" className="screen__subtitle">
            Les 7 prochains jours
          </h2>
          {next.length === 0 ? (
            <Empty title="Aucun rappel prévu.">
              <Link href="/rappels" className="text-link">
                Ajouter un rappel
              </Link>
            </Empty>
          ) : (
            <ul className="rows">
              {next.map((a) => (
                <li key={`${a.reminderId}${a.at.toISOString()}`} className="row">
                  <span className="row__name">{a.title}</span>
                  <span className="row__meta">{formatMoment(a.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

// --- Stocks ---

function Stocks({ state, profileId, writable }: ScreenProps) {
  const supplies = listOf(state.tables, 'supply', profileId);
  return (
    <>
      {writable && (
        <AddPanel label="Ajouter un consommable">
          {(close) => (
            <SupplyForm
              submit="Ajouter au stock"
              onCancel={close}
              onSave={async (input) => {
                await client.mutate({
                  type: 'supply.create',
                  profileId,
                  tempId: client.newId(),
                  input,
                });
                close();
              }}
            />
          )}
        </AddPanel>
      )}
      {supplies.length === 0 ? (
        <Empty title="Aucun consommable.">
          Ajoutez vos capteurs, bandelettes ou kits resucrage : DiaBrain signale ce qui baisse ou
          périme.
        </Empty>
      ) : (
        <ul className="rows">
          {supplies.map((s) => (
            <SupplyRow key={s.id} supply={s} writable={writable} />
          ))}
        </ul>
      )}
    </>
  );
}

function SupplyForm({
  supply,
  submit,
  onSave,
  onCancel,
}: {
  supply?: Supply;
  submit: string;
  onCancel: () => void;
  onSave: (input: {
    name: string;
    category: Supply['category'];
    quantity: number;
    lowStockThreshold: number;
    expiresAt: string | undefined;
    daysPerUnit: number | undefined;
  }) => Promise<void>;
}) {
  return (
    <Form
      submit={submit}
      onCancel={onCancel}
      onSubmit={(d) =>
        onSave({
          name: text(d, 'name'),
          category: text(d, 'category') as Supply['category'],
          quantity: integer(d, 'quantity'),
          lowStockThreshold: integer(d, 'threshold'),
          expiresAt: toIsoDay(text(d, 'expiresAt')),
          daysPerUnit: integer(d, 'daysPerUnit') || undefined,
        })
      }
    >
      <Field label="Nom" name="name" required maxLength={200} defaultValue={supply?.name} />
      <SelectField
        label="Type"
        name="category"
        options={options(SUPPLY_LABELS).filter(([id]) => SUPPLY_CATEGORIES.includes(id))}
        defaultValue={supply?.category}
      />
      <Field
        label="Quantité"
        name="quantity"
        type="number"
        inputMode="numeric"
        min={0}
        required
        defaultValue={supply?.quantity ?? 1}
      />
      <Field
        label="Me prévenir à partir de"
        name="threshold"
        type="number"
        inputMode="numeric"
        min={0}
        required
        defaultValue={supply?.lowStockThreshold ?? 1}
      />
      <Field
        label="Date de péremption (facultatif)"
        name="expiresAt"
        type="date"
        defaultValue={fromIsoDay(supply?.expiresAt)}
      />
      <Field
        label="Jours d'usage d'une unité (facultatif)"
        name="daysPerUnit"
        type="number"
        inputMode="numeric"
        min={1}
        max={365}
        hint="Sert à compter les unités à emporter en voyage."
        defaultValue={supply?.daysPerUnit ?? ''}
      />
    </Form>
  );
}

function SupplyRow({ supply: s, writable }: { supply: Supply; writable: boolean }) {
  const [editing, setEditing] = useState(false);
  const at = { profileId: s.profileId, id: s.id };
  const move = (delta: number) =>
    void client.mutate({
      type: 'supply.move',
      ...at,
      input: { delta, reason: delta > 0 ? 'restock' : 'use' },
    });
  return (
    <li className="row">
      <div>
        <p className="row__name">{s.name}</p>
        <p className="row__meta">
          {SUPPLY_LABELS[s.category]}
          {s.expiresAt && `, péremption ${formatDay(s.expiresAt)}`}
        </p>
        <p className="tags">
          {s.level !== 'ok' && (
            <span className={`tag tag--${s.level === 'empty' ? 'urgent' : 'soon'}`}>
              {LEVEL_LABELS[s.level]}
            </span>
          )}
          {(s.expiry === 'expired' || s.expiry === 'expiring-soon') && (
            <span className={`tag tag--${s.expiry === 'expired' ? 'urgent' : 'soon'}`}>
              {EXPIRY_LABELS[s.expiry]}
            </span>
          )}
        </p>
      </div>
      <div className="stepper">
        {writable && (
          <button
            type="button"
            className="icon-button icon-button--line"
            disabled={s.quantity === 0}
            onClick={() => move(-1)}
            aria-label={`Utiliser une unité : ${s.name}`}
          >
            <Icon name="minus" />
          </button>
        )}
        <output className="stepper__value" aria-label={`Quantité de ${s.name}`}>
          {s.quantity}
        </output>
        {writable && (
          <button
            type="button"
            className="icon-button icon-button--line"
            onClick={() => move(1)}
            aria-label={`Ajouter une unité : ${s.name}`}
          >
            <Icon name="plus" />
          </button>
        )}
      </div>
      {writable && (
        <div className="row__actions">
          <button
            type="button"
            className="button button--quiet"
            aria-expanded={editing}
            onClick={() => setEditing((v) => !v)}
          >
            Modifier<span className="visually-hidden"> {s.name}</span>
          </button>
          <DeleteButton
            what={s.name}
            onConfirm={() => void client.mutate({ type: 'supply.delete', ...at })}
          />
        </div>
      )}
      {editing && (
        <div className="row__form">
          <SupplyForm
            supply={s}
            submit="Enregistrer"
            onCancel={() => setEditing(false)}
            onSave={async ({ quantity, ...input }) => {
              await client.mutate({
                type: 'supply.update',
                ...at,
                input: {
                  ...input,
                  expiresAt: input.expiresAt ?? null,
                  daysPerUnit: input.daysPerUnit ?? null,
                  // Inchangée, la quantité n'est pas envoyée : un autre appareil a pu la modifier.
                  ...(quantity !== s.quantity && { quantity }),
                },
              });
              setEditing(false);
            }}
          />
        </div>
      )}
    </li>
  );
}

// --- Sacs ---

function Bags({ state, profileId, writable }: ScreenProps) {
  const bags = listOf(state.tables, 'bag', profileId);
  const supplies = listOf(state.tables, 'supply', profileId);
  return (
    <>
      {writable && (
        <AddPanel label="Ajouter un sac">
          {(close) => (
            <Form
              submit="Créer le sac"
              onCancel={close}
              onSubmit={async (d) => {
                await client.mutate({
                  type: 'bag.create',
                  profileId,
                  tempId: client.newId(),
                  input: {
                    name: text(d, 'name'),
                    activity: text(d, 'activity') as Bag['activity'],
                    items: [],
                  },
                });
                close();
              }}
            >
              <Field label="Nom du sac" name="name" required maxLength={200} />
              <SelectField
                label="Activité"
                name="activity"
                options={BAG_ACTIVITIES.map((a) => [a, ACTIVITY_LABELS[a]])}
              />
            </Form>
          )}
        </AddPanel>
      )}
      {bags.length === 0 ? (
        <Empty title="Aucun sac.">
          Créez un sac par activité, puis listez ce qu&apos;il doit contenir.
        </Empty>
      ) : (
        <ul className="rows">
          {bags.map((b) => (
            <BagRow key={b.id} bag={b} supplies={supplies} writable={writable} />
          ))}
        </ul>
      )}
      {bags.length > 0 && (
        <p>
          <Link href="/sacs/verification" className="text-link">
            Vérifier un sac avant de partir
          </Link>
        </p>
      )}
    </>
  );
}

function BagRow({ bag, supplies, writable }: { bag: Bag; supplies: Supply[]; writable: boolean }) {
  const [adding, setAdding] = useState(false);
  const at = { profileId: bag.profileId, id: bag.id };
  const save = (items: Bag['items']) =>
    client.mutate({
      type: 'bag.update',
      ...at,
      input: {
        items: items.map((i) => ({
          label: i.label,
          requiredQuantity: i.requiredQuantity,
          packedQuantity: i.packedQuantity,
          ...(i.supplyItemId && { supplyItemId: i.supplyItemId }),
        })),
      },
    });
  return (
    <li className="row">
      <div>
        <h2 className="row__name">{bag.name}</h2>
        <p className="row__meta">{ACTIVITY_LABELS[bag.activity]}</p>
      </div>
      <span className={`tag tag--${bag.readiness.ready ? 'ok' : 'soon'}`}>
        {bag.items.length === 0 ? 'Vide' : bag.readiness.ready ? 'Prêt' : 'Incomplet'}
      </span>
      {bag.items.length > 0 && (
        <ul className="bag-items">
          {bag.items.map((i) => (
            <li key={i.id}>
              <span>
                {i.label}, {i.requiredQuantity}
              </span>
              {writable && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => void save(bag.items.filter((x) => x.id !== i.id))}
                >
                  Retirer<span className="visually-hidden"> {i.label}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {writable && (
        <div className="row__actions">
          <button
            type="button"
            className="button button--quiet"
            aria-expanded={adding}
            onClick={() => setAdding((v) => !v)}
          >
            Ajouter un article<span className="visually-hidden"> à {bag.name}</span>
          </button>
          <DeleteButton
            what={bag.name}
            onConfirm={() => void client.mutate({ type: 'bag.delete', ...at })}
          />
        </div>
      )}
      {adding && (
        <div className="row__form">
          <Form
            submit="Ajouter au sac"
            onCancel={() => setAdding(false)}
            onSubmit={async (d) => {
              const supply = supplies.find((s) => s.id === text(d, 'supply'));
              const label = text(d, 'label') || supply?.name;
              if (!label)
                throw new Error('Donnez un nom à l’article ou choisissez un consommable.');
              await save([
                ...bag.items,
                {
                  id: '',
                  label,
                  requiredQuantity: integer(d, 'quantity'),
                  packedQuantity: 0,
                  supplyItemId: supply?.id ?? null,
                },
              ]);
              setAdding(false);
            }}
          >
            <SelectField
              label="Pris dans le stock (facultatif)"
              name="supply"
              options={[
                ['', 'Non relié au stock'],
                ...supplies.map((s) => [s.id, s.name] as const),
              ]}
            />
            <Field
              label="Nom de l'article"
              name="label"
              maxLength={200}
              hint="Laissez vide pour reprendre le nom du consommable choisi."
            />
            <Field
              label="Quantité à emporter"
              name="quantity"
              type="number"
              inputMode="numeric"
              min={1}
              required
              defaultValue={1}
            />
          </Form>
        </div>
      )}
    </li>
  );
}

// --- Vérification des sacs ---

function ReadyCheck({ state, profileId, writable }: ScreenProps) {
  const bags = listOf(state.tables, 'bag', profileId).filter((b) => b.items.length > 0);
  const canRefill = writable && client.canWrite(profileId, 'stocks');
  if (bags.length === 0) {
    return (
      <Empty title="Aucun sac à vérifier.">
        <Link href="/sacs" className="text-link">
          Préparer la liste d&apos;un sac
        </Link>
      </Empty>
    );
  }
  return (
    <>
      {bags.map((bag) => {
        const at = { profileId, id: bag.id };
        const stocked = bag.readiness.missing.some(
          (m) => m.supplyItemId && (state.tables.supply[m.supplyItemId]?.quantity ?? 0) > 0,
        );
        const hasLinked = bag.items.some((i) => i.supplyItemId && i.packedQuantity > 0);
        return (
          <section key={bag.id} className="panel" aria-labelledby={`sac-${bag.id}`}>
            <h2 id={`sac-${bag.id}`} className="panel__title">
              {bag.name}
            </h2>
            <Progress
              done={bag.items.filter((i) => i.packedQuantity >= i.requiredQuantity).length}
              total={bag.items.length}
              label={`Contenu : ${bag.name}`}
            >
              {bag.readiness.ready
                ? 'Tout est dans le sac. Vous pouvez partir.'
                : `Il manque : ${bag.readiness.missing.map((m) => `${m.label} (${m.missing})`).join(', ')}.`}
            </Progress>
            <ul className="checklist">
              {bag.items.map((i) => (
                <li key={i.id}>
                  <CheckField
                    disabled={!writable}
                    checked={i.packedQuantity >= i.requiredQuantity}
                    onChange={(e) =>
                      void client.mutate({
                        type: 'bag.pack',
                        ...at,
                        itemId: i.id,
                        packedQuantity: e.currentTarget.checked ? i.requiredQuantity : 0,
                      })
                    }
                    label={`${i.label}, ${i.packedQuantity} sur ${i.requiredQuantity}`}
                  />
                </li>
              ))}
            </ul>
            <p className="row__meta">
              {bag.lastCheckAt
                ? `Dernière vérification : ${formatMoment(bag.lastCheckAt)}`
                : 'Jamais vérifié'}
            </p>
            {writable && (
              <div className="row__actions">
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => void client.mutate({ type: 'bag.check', ...at })}
                >
                  Marquer comme vérifié
                </button>
                {canRefill && stocked && (
                  <ActionButton
                    onAction={async () => {
                      // Les cases cochées hors ligne doivent être connues avant de compléter.
                      await client.sync();
                      await client.online(
                        'POST',
                        `/v1/profiles/${profileId}/bags/${client.resolveId(bag.id)}/refill`,
                        { body: {} },
                      );
                    }}
                  >
                    Compléter depuis le stock
                  </ActionButton>
                )}
                <details className="more">
                  <summary className="button button--quiet">
                    Autres actions
                    <Icon name="caret" />
                  </summary>
                  <div className="more__list">
                    <button
                      type="button"
                      className="button button--quiet"
                      onClick={() =>
                        void client.mutate({ type: 'bag.reset', ...at, returnToStock: false })
                      }
                    >
                      Vider : tout a servi
                    </button>
                    {canRefill && hasLinked && (
                      <button
                        type="button"
                        className="button button--quiet"
                        onClick={() =>
                          void client.mutate({ type: 'bag.reset', ...at, returnToStock: true })
                        }
                      >
                        Vider : remettre au stock
                      </button>
                    )}
                  </div>
                </details>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

// --- Rappels ---

function ReminderForm({
  reminder,
  submit,
  onSave,
  onCancel,
}: {
  reminder?: Reminder;
  submit: string;
  onCancel: () => void;
  onSave: (input: {
    title: string;
    kind: Reminder['kind'];
    firstAt: string;
    rrule: string | undefined;
  }) => Promise<void>;
}) {
  const custom = reminder?.rrule && !REPEAT_OPTIONS.some((o) => o.value === reminder.rrule);
  return (
    <Form
      submit={submit}
      onCancel={onCancel}
      onSubmit={(d) =>
        onSave({
          title: text(d, 'title'),
          kind: (optional(d, 'kind') ?? reminder?.kind ?? 'routine') as Reminder['kind'],
          firstAt: new Date(text(d, 'firstAt')).toISOString(),
          rrule: optional(d, 'rrule'),
        })
      }
    >
      <Field label="Titre" name="title" required maxLength={200} defaultValue={reminder?.title} />
      {!reminder?.automatic && (
        <SelectField
          label="Type"
          name="kind"
          options={REMINDER_KINDS.map((k) => [k, REMINDER_LABELS[k]])}
          defaultValue={reminder?.kind ?? 'routine'}
        />
      )}
      <Field
        label="Date et heure"
        name="firstAt"
        type="datetime-local"
        required
        defaultValue={toLocalInput(
          reminder ? new Date(reminder.firstAt) : new Date(Date.now() + 60 * 60 * 1000),
        )}
      />
      <SelectField
        label="Répétition"
        name="rrule"
        options={[
          ...REPEAT_OPTIONS.map((o) => [o.value, o.label] as const),
          ...(custom ? [[reminder.rrule!, 'Récurrence personnalisée'] as const] : []),
        ]}
        defaultValue={reminder?.rrule ?? ''}
      />
    </Form>
  );
}

function Reminders({ state, profileId, writable }: ScreenProps) {
  const reminders = listOf(state.tables, 'reminder', profileId);
  return (
    <>
      {writable && (
        <AddPanel label="Ajouter un rappel">
          {(close) => (
            <ReminderForm
              submit="Créer le rappel"
              onCancel={close}
              onSave={async (input) => {
                await client.mutate({
                  type: 'reminder.create',
                  profileId,
                  tempId: client.newId(),
                  input: { ...input, active: true },
                });
                close();
              }}
            />
          )}
        </AddPanel>
      )}
      <p className="row__meta">
        Pour être prévenu quand DiaBrain est fermé, activez les notifications dans{' '}
        <Link href="/reglages" className="text-link">
          Réglages
        </Link>
        .
      </p>
      {reminders.length === 0 ? (
        <Empty title="Aucun rappel.">
          Changement de capteur, rendez-vous, commande à passer : notez-le une fois.
        </Empty>
      ) : (
        <ul className="rows">
          {reminders.map((r) => (
            <ReminderRow key={r.id} reminder={r} writable={writable} />
          ))}
        </ul>
      )}
    </>
  );
}

function ReminderRow({ reminder: r, writable }: { reminder: Reminder; writable: boolean }) {
  const [editing, setEditing] = useState(false);
  const at = { profileId: r.profileId, id: r.id };
  const overdue = r.active && !r.rrule && new Date(r.firstAt) < new Date();
  return (
    <li className="row">
      <div>
        <p className="row__name">{r.title}</p>
        <p className="row__meta">
          {REMINDER_LABELS[r.kind]}, {repeatLabel(r.rrule).toLowerCase()}
          {r.automatic && ', créé par DiaBrain'}
        </p>
        <p className="row__meta">
          {overdue
            ? `Prévu ${formatMoment(r.firstAt)}`
            : r.nextAt
              ? `Prochain : ${formatMoment(r.nextAt)}`
              : 'Terminé'}
        </p>
      </div>
      {overdue && <span className="tag tag--soon">En retard</span>}
      {writable && (
        <div className="row__actions">
          <button
            type="button"
            className="button button--quiet"
            onClick={() =>
              void client.mutate({ type: 'reminder.update', ...at, input: { active: !r.active } })
            }
          >
            {r.active ? (r.rrule ? 'Mettre en pause' : 'Marquer comme fait') : 'Réactiver'}
            <span className="visually-hidden"> : {r.title}</span>
          </button>
          <button
            type="button"
            className="button button--quiet"
            aria-expanded={editing}
            onClick={() => setEditing((v) => !v)}
          >
            Modifier<span className="visually-hidden"> {r.title}</span>
          </button>
          <DeleteButton
            what={r.title}
            onConfirm={() => void client.mutate({ type: 'reminder.delete', ...at })}
          />
        </div>
      )}
      {editing && (
        <div className="row__form">
          <ReminderForm
            reminder={r}
            submit="Enregistrer"
            onCancel={() => setEditing(false)}
            onSave={async ({ kind, rrule, ...input }) => {
              await client.mutate({
                type: 'reminder.update',
                ...at,
                input: { ...input, rrule: rrule ?? null, ...(!r.automatic && { kind }) },
              });
              setEditing(false);
            }}
          />
        </div>
      )}
    </li>
  );
}

// --- Voyages ---

const CHECK_LABELS: Record<string, string> = {
  ok: 'En ordre',
  missing: 'Manquant',
  expired: 'Expiré',
  'expires-during-trip': 'Expire pendant le voyage',
};

function Trips({ state, profileId, writable }: ScreenProps) {
  const trips = listOf(state.tables, 'trip', profileId);
  return (
    <>
      {writable && (
        <AddPanel label="Ajouter un voyage">
          {(close) => (
            <Form
              submit="Créer le voyage"
              onCancel={close}
              onSubmit={async (d) => {
                const [startDate, endDate] = [text(d, 'start'), text(d, 'end')];
                if (endDate < startDate)
                  throw new Error('La date de retour doit suivre la date de départ.');
                await client.mutate({
                  type: 'trip.create',
                  profileId,
                  tempId: client.newId(),
                  input: {
                    destination: text(d, 'destination'),
                    startDate: toIsoDay(startDate)!,
                    endDate: toIsoDay(endDate)!,
                    spareUnits: integer(d, 'spare'),
                    timezoneChange: d.get('timezone') === 'on',
                  },
                });
                close();
              }}
            >
              <Field label="Destination" name="destination" required maxLength={200} />
              <Field label="Départ" name="start" type="date" required />
              <Field label="Retour" name="end" type="date" required />
              <Field
                label="Unités de réserve par consommable"
                name="spare"
                type="number"
                inputMode="numeric"
                min={0}
                max={50}
                defaultValue={0}
                required
              />
              <CheckField label="Le voyage change de fuseau horaire" name="timezone" />
            </Form>
          )}
        </AddPanel>
      )}
      {trips.length === 0 ? (
        <Empty title="Aucun voyage.">
          Indiquez les dates : DiaBrain compte les unités à emporter à partir de votre stock.
        </Empty>
      ) : (
        trips.map((t) => <TripPanel key={t.id} trip={t} state={state} writable={writable} />)
      )}
    </>
  );
}

function TripPanel({
  trip,
  state,
  writable,
}: {
  trip: Trip;
  state: ScreenProps['state'];
  writable: boolean;
}) {
  const plan = planTrip(state.tables, trip);
  const at = { profileId: trip.profileId, id: trip.id };
  return (
    <section className="panel" aria-labelledby={`voyage-${trip.id}`}>
      <h2 id={`voyage-${trip.id}`} className="panel__title">
        {trip.destination}
      </h2>
      <p className="row__meta">
        Du {formatDay(trip.startDate)} au {formatDay(trip.endDate)}, {trip.days}{' '}
        {trip.days > 1 ? 'jours' : 'jour'}
      </p>
      <ul className="rows">
        {plan.lines.map((l) => (
          <li key={l.supplyItemId} className="row">
            <span className="row__name">{l.name}</span>
            <span className="row__meta">
              {l.needed} à emporter{l.shortfall > 0 && `, il en manque ${l.shortfall}`}
              {l.expiresDuringTrip && ', une partie périme pendant le voyage'}
            </span>
          </li>
        ))}
        {plan.checks.map((c) => (
          <li key={c.id} className="row">
            <span className="row__name">{c.label}</span>
            <span className={`tag tag--${c.status === 'ok' ? 'ok' : 'soon'}`}>
              {CHECK_LABELS[c.status] ?? 'À vérifier'}
            </span>
          </li>
        ))}
      </ul>
      {plan.unplanned.length > 0 && (
        <p className="row__meta">
          Sans durée d&apos;usage, à compter vous-même :{' '}
          {plan.unplanned.map((u) => u.name).join(', ')}.
        </p>
      )}
      {plan.notes.map((n) => (
        <p key={n} className="row__meta">
          {n}
        </p>
      ))}
      {writable && (
        <div className="row__actions">
          <ActionButton
            onAction={async () => {
              await client.sync();
              await client.online(
                'POST',
                `/v1/profiles/${trip.profileId}/trips/${client.resolveId(trip.id)}/prepare`,
                { body: {} },
              );
            }}
          >
            {trip.bagId ? 'Mettre à jour le sac de voyage' : 'Créer le sac de voyage'}
          </ActionButton>
          <DeleteButton
            what={trip.destination}
            onConfirm={() => void client.mutate({ type: 'trip.delete', ...at })}
          />
        </div>
      )}
    </section>
  );
}

// --- Coffre-fort ---

const VAULT_TYPES = 'application/pdf,image/jpeg,image/png,image/heic,image/webp';
const STATUS_LABELS = { pending: 'Vérification en cours', rejected: 'Refusé', ready: '' } as const;

function Vault({ state, profileId, writable }: ScreenProps) {
  const documents = listOf(state.tables, 'document', profileId);
  const base = `/v1/profiles/${profileId}/vault/documents`;
  return (
    <>
      {writable && (
        <AddPanel label="Ajouter un document">
          {(close) => (
            <Form
              submit="Envoyer le document"
              onCancel={close}
              onSubmit={async (d) => {
                await uploadDocument(base, d);
                close();
              }}
            >
              <Field
                label="Fichier ou photo"
                name="file"
                type="file"
                accept={VAULT_TYPES}
                required
                hint="PDF ou photo, 20 Mo au maximum. L'envoi demande une connexion."
              />
              <Field label="Titre" name="title" required maxLength={200} />
              <SelectField label="Type" name="kind" options={options(DOCUMENT_LABELS)} />
              <Field label="Valable jusqu'au (facultatif)" name="expiresAt" type="date" />
            </Form>
          )}
        </AddPanel>
      )}
      {documents.length === 0 ? (
        <Empty title="Aucun document.">Rangez ici ordonnances, certificats et PAI.</Empty>
      ) : (
        <ul className="rows">
          {documents.map((doc) => {
            const expiry = expiryStatus(doc.expiresAt ? new Date(doc.expiresAt) : null);
            return (
              <li key={doc.id} className="row">
                <div>
                  <p className="row__name">{doc.title}</p>
                  <p className="row__meta">
                    {DOCUMENT_LABELS[doc.kind]}
                    {doc.expiresAt && `, valable jusqu'au ${formatDay(doc.expiresAt)}`}
                  </p>
                  <p className="tags">
                    {doc.processing.status !== 'ready' && (
                      <span className="tag tag--soon">{STATUS_LABELS[doc.processing.status]}</span>
                    )}
                    {(expiry === 'expired' || expiry === 'expiring-soon') && (
                      <span className={`tag tag--${expiry === 'expired' ? 'urgent' : 'soon'}`}>
                        {EXPIRY_LABELS[expiry]}
                      </span>
                    )}
                  </p>
                </div>
                <div className="row__actions">
                  {doc.processing.status !== 'rejected' && (
                    <ActionButton
                      onAction={async () => {
                        const { url } = await client.online<{ url: string }>(
                          'GET',
                          `${base}/${doc.id}/download`,
                        );
                        window.location.assign(url);
                      }}
                    >
                      Ouvrir<span className="visually-hidden"> {doc.title}</span>
                    </ActionButton>
                  )}
                  {writable && (
                    <DeleteButton
                      what={doc.title}
                      onConfirm={() => void client.online('DELETE', `${base}/${doc.id}`)}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

async function uploadDocument(base: string, d: FormData) {
  const file = d.get('file') as File;
  const { document, upload } = await client.online<{
    document: { id: string };
    upload: { url: string; headers: Record<string, string> };
  }>('POST', base, {
    body: {
      title: text(d, 'title'),
      kind: text(d, 'kind'),
      expiresAt: toIsoDay(text(d, 'expiresAt')),
      tags: [],
      mimeType: file.type,
      sizeBytes: file.size,
    },
  });
  const sent = await fetch(upload.url, {
    method: 'PUT',
    body: file,
    // Le navigateur fixe lui-même la longueur et refuse qu'on l'impose.
    headers: Object.fromEntries(
      Object.entries(upload.headers).filter(([k]) => k.toLowerCase() !== 'content-length'),
    ),
  }).catch(() => null);
  if (!sent?.ok) throw new Error("Le fichier n'a pas pu être envoyé. Réessayez.");
  await client.online('POST', `${base}/${document.id}/complete`, { body: {} });
}

// --- Carte d'urgence ---

function Emergency({ state, profileId, writable }: ScreenProps) {
  const card = state.tables['emergency-card'][profileId];
  const [editing, setEditing] = useState(false);
  if (editing || (!card && writable)) {
    return (
      <section className="panel" aria-label="Modifier la carte d'urgence">
        <CardForm
          card={card}
          name={state.scope.find((s) => s.profileId === profileId)?.firstName}
          onCancel={card ? () => setEditing(false) : undefined}
          onSave={async (d) => {
            await client.mutate({ type: 'card.put', profileId, input: readCard(d, card) });
            setEditing(false);
          }}
        />
      </section>
    );
  }
  if (!card) return <Empty title="Pas de carte.">La carte n&apos;a pas encore été remplie.</Empty>;
  return (
    <>
      <EmergencyView card={card} />
      <p className="row__meta">
        Enregistrée sur cet appareil : elle s&apos;ouvre sans réseau. Mise à jour le{' '}
        {formatMoment(card.updatedAt)}.
      </p>
      {writable && (
        <div className="row__actions">
          <button type="button" className="button button--quiet" onClick={() => setEditing(true)}>
            Modifier la carte
          </button>
        </div>
      )}
    </>
  );
}

function EmergencyView({ card }: { card: EmergencyCard }) {
  return (
    <article className="urgent-card" aria-label={`Carte d'urgence de ${card.displayName}`}>
      <p className="urgent-card__name">{card.displayName}.</p>
      <p className="urgent-card__condition">{card.condition}</p>
      {card.instructions && <p className="urgent-card__text">{card.instructions}</p>}
      {card.contacts.length > 0 && (
        <ul className="urgent-card__contacts">
          {card.contacts.map((c) => (
            <li key={`${c.name}${c.phone}`}>
              <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="button button--inverse">
                <Icon name="phone" />
                <span>
                  Appeler {c.name}
                  {c.relationship && ` (${c.relationship})`}{' '}
                  <span className="phone">{c.phone}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <dl>
        {card.equipment.length > 0 && (
          <div>
            <dt>Matériel porté</dt>
            <dd>{card.equipment.join(', ')}</dd>
          </div>
        )}
        <div>
          <dt>Allergies</dt>
          <dd>{card.allergies.length > 0 ? card.allergies.join(', ') : 'Aucune indiquée'}</dd>
        </div>
      </dl>
    </article>
  );
}

function TextArea({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & React.ComponentProps<'textarea'>) {
  const id = `zone-${props.name}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} rows={3} aria-describedby={hint && `${id}-aide`} {...props} />
      {hint && (
        <p id={`${id}-aide`} className="field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}

function CardForm({
  card,
  name,
  onSave,
  onCancel,
}: {
  card?: EmergencyCard;
  name?: string;
  onSave: (d: FormData) => Promise<void>;
  onCancel?: () => void;
}) {
  return (
    <Form submit="Enregistrer la carte" onSubmit={onSave} onCancel={onCancel}>
      <Field
        label="Nom affiché"
        name="displayName"
        required
        maxLength={200}
        defaultValue={card?.displayName ?? name}
      />
      <TextArea
        label="Matériel porté"
        name="equipment"
        hint="Un par ligne : pompe, capteur."
        defaultValue={card?.equipment.join('\n')}
      />
      <TextArea
        label="Allergies"
        name="allergies"
        hint="Une par ligne."
        defaultValue={card?.allergies.join('\n')}
      />
      <TextArea
        label="Consignes pour la personne qui aide"
        name="instructions"
        maxLength={2000}
        hint="Écrites par vous, affichées telles quelles."
        defaultValue={card?.instructions ?? ''}
      />
      {CONTACT_SLOTS.map((i) => (
        <fieldset key={i} className="fieldset">
          <legend>Contact {i + 1}</legend>
          <Field
            label="Nom"
            name={`contact-name-${i}`}
            maxLength={200}
            defaultValue={card?.contacts[i]?.name}
          />
          <Field
            label="Lien (facultatif)"
            name={`contact-relationship-${i}`}
            maxLength={200}
            defaultValue={card?.contacts[i]?.relationship ?? ''}
          />
          <Field
            label="Téléphone"
            name={`contact-phone-${i}`}
            type="tel"
            minLength={4}
            maxLength={30}
            defaultValue={card?.contacts[i]?.phone}
          />
        </fieldset>
      ))}
    </Form>
  );
}

const BODIES: Record<ScreenId, (props: ScreenProps) => React.ReactNode> = {
  'my-brain': MyBrain,
  stocks: Stocks,
  'smart-bags': Bags,
  'ready-check': ReadyCheck,
  reminders: Reminders,
  'dia-travel': Trips,
  'dia-vault': Vault,
  'emergency-card': Emergency,
};
