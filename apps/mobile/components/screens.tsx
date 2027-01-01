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
  type ScreenId,
  type State,
  type Supply,
  type Trip,
} from '@diabrain/client';
import {
  BAG_ACTIVITIES,
  REMINDER_KINDS,
  SUPPLY_CATEGORIES,
  expiryStatus,
  getFeature,
  type DocumentKind,
} from '@diabrain/core';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { client, fromIsoDay, toIsoDay } from '../lib/diabrain';
import { Icon } from './icons';
import { Screen, type ScreenProps } from './screen';
import {
  ActionButton,
  Button,
  Empty,
  Form,
  IconButton,
  LinkButton,
  LinkPressable,
  MoreActions,
  Panel,
  Progress,
  Subtitle,
  Tag,
  confirmDelete,
  useStyles,
  type FieldSpec,
  type FormValues,
} from './ui';

const options = <T extends string>(ids: readonly T[], labels: Record<T, string>) =>
  ids.map((id) => [id, labels[id]] as const);
const dayOf = (value: string | undefined) => (value ? toIsoDay(new Date(value)) : undefined);
const dayValue = (iso: string | null | undefined) => (iso ? fromIsoDay(iso).toISOString() : '');
const numeric = { keyboardType: 'number-pad' } as const;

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
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!open)
    return <Button label={label} kind="primary" icon="plus" onPress={() => setOpen(true)} />;
  return <Panel title={label}>{children(() => setOpen(false))}</Panel>;
}

function Rows({ children }: { children: ReactNode }) {
  const { s } = useStyles();
  return <View style={s.rows}>{children}</View>;
}

// --- Mon espace ---

const PRIORITIES = {
  urgent: ['urgent', 'Urgent'],
  soon: ['soon', 'Bientôt'],
  info: ['ok', 'À prévoir'],
} as const;

function FirstSteps({ state, profileId }: Pick<ScreenProps, 'state' | 'profileId'>) {
  const { s, colors } = useStyles();
  const steps = firstSteps(state, profileId);
  const done = steps.filter((x) => x.done).length;
  // Un proche en lecture seule n'a rien à préparer.
  const allowed = steps.every((x) => !x.feature || client.canWrite(profileId, x.feature));
  if (done === steps.length || !allowed) return null;
  return (
    <Panel title="Premiers pas">
      <Progress done={done} total={steps.length}>
        {done} {done > 1 ? 'étapes faites' : 'étape faite'} sur {steps.length}
      </Progress>
      <View>
        {steps.map((x) =>
          x.done || !x.feature ? (
            <View key={x.label} style={s.check} accessible accessibilityLabel={`${x.label}, fait`}>
              <Icon name="done" color={colors.ink} />
              <Text style={[s.soft, s.flex]}>{x.label}</Text>
            </View>
          ) : (
            <LinkPressable
              key={x.label}
              href={getFeature(x.feature).path as Href}
              style={({ pressed }) => [s.check, pressed && s.pressed]}
            >
              <Icon name="todo" color={colors.ink} />
              <Text style={[s.label, s.underline, s.flex, { color: colors.accent }]}>
                {x.label}
              </Text>
            </LinkPressable>
          ),
        )}
      </View>
    </Panel>
  );
}

export function MyBrain({ state, profileId }: ScreenProps) {
  const { s } = useStyles();
  const now = new Date();
  const actions = actionsFor(state, profileId, now);
  const next = agenda(state, profileId, now, { days: 7, limit: 8 }).filter((a) => !a.overdue);
  return (
    <>
      <FirstSteps state={state} profileId={profileId} />
      <Subtitle>À faire maintenant</Subtitle>
      {actions.length === 0 ? (
        <Empty title="Rien à faire.">Stocks, sacs, documents et rappels sont en ordre.</Empty>
      ) : (
        <Rows>
          {actions.map((a) => {
            const [kind, label] = PRIORITIES[a.priority];
            return (
              <LinkPressable
                key={a.id}
                href={getFeature(a.feature).path as Href}

                style={({ pressed }) => [s.row, s.rowHead, pressed && s.rowPressed]}
              >
                <Text style={[s.rowName, s.flex]}>{a.title}</Text>
                <Tag kind={kind}>{label}</Tag>
              </LinkPressable>
            );
          })}
        </Rows>
      )}
      <Subtitle>Les 7 prochains jours</Subtitle>
      {next.length === 0 ? (
        <Empty title="Aucun rappel prévu.">Ajoutez-en un depuis l&apos;onglet Rappels.</Empty>
      ) : (
        <Rows>
          {next.map((a) => (
            <View key={`${a.reminderId}${a.at.toISOString()}`} style={s.row}>
              <Text style={s.rowName}>{a.title}</Text>
              <Text style={s.soft}>{formatMoment(a.at)}</Text>
            </View>
          ))}
        </Rows>
      )}
    </>
  );
}

// --- Stocks ---

const supplyFields = (supply?: Supply): FieldSpec[] => [
  { name: 'name', label: 'Nom', required: true, initial: supply?.name },
  {
    name: 'category',
    label: 'Type',
    type: 'choice',
    options: options(SUPPLY_CATEGORIES, SUPPLY_LABELS),
    initial: supply?.category,
  },
  {
    name: 'quantity',
    label: 'Quantité',
    type: 'number',
    required: true,
    initial: String(supply?.quantity ?? 1),
    input: numeric,
  },
  {
    name: 'threshold',
    label: 'Me prévenir à partir de',
    type: 'number',
    required: true,
    initial: String(supply?.lowStockThreshold ?? 1),
  },
  {
    name: 'expiresAt',
    label: 'Date de péremption (facultatif)',
    type: 'date',
    initial: dayValue(supply?.expiresAt),
  },
  {
    name: 'daysPerUnit',
    label: "Jours d'usage d'une unité (facultatif)",
    type: 'number',
    hint: 'Sert à compter les unités à emporter en voyage.',
    initial: supply?.daysPerUnit ? String(supply.daysPerUnit) : '',
  },
];

const readSupply = (v: FormValues) => ({
  name: v.name!,
  category: v.category as Supply['category'],
  quantity: Number(v.quantity),
  lowStockThreshold: Number(v.threshold),
  expiresAt: dayOf(v.expiresAt),
  daysPerUnit: Number(v.daysPerUnit) || undefined,
});

function Stocks({ state, profileId, writable }: ScreenProps) {
  const supplies = listOf(state.tables, 'supply', profileId);
  return (
    <>
      {writable && (
        <AddPanel label="Ajouter un consommable">
          {(close) => (
            <Form
              fields={supplyFields()}
              submit="Ajouter au stock"
              onCancel={close}
              onSubmit={async (v) => {
                await client.mutate({
                  type: 'supply.create',
                  profileId,
                  tempId: client.newId(),
                  input: readSupply(v),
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
        <Rows>
          {supplies.map((supply) => (
            <SupplyRow key={supply.id} supply={supply} writable={writable} />
          ))}
        </Rows>
      )}
    </>
  );
}

function SupplyRow({ supply, writable }: { supply: Supply; writable: boolean }) {
  const { s } = useStyles();
  const [editing, setEditing] = useState(false);
  const at = { profileId: supply.profileId, id: supply.id };
  const move = (delta: number) =>
    void client.mutate({
      type: 'supply.move',
      ...at,
      input: { delta, reason: delta > 0 ? 'restock' : 'use' },
    });
  return (
    <View style={s.row}>
      <View style={s.rowHead}>
        <View style={[s.flex, { gap: 4 }]}>
          <Text style={s.rowName}>{supply.name}</Text>
          <Text style={s.soft}>
            {SUPPLY_LABELS[supply.category]}
            {supply.expiresAt && `, péremption ${formatDay(supply.expiresAt)}`}
          </Text>
          {supply.level !== 'ok' && (
            <Tag kind={supply.level === 'empty' ? 'urgent' : 'soon'}>
              {LEVEL_LABELS[supply.level]}
            </Tag>
          )}
          {(supply.expiry === 'expired' || supply.expiry === 'expiring-soon') && (
            <Tag kind={supply.expiry === 'expired' ? 'urgent' : 'soon'}>
              {EXPIRY_LABELS[supply.expiry]}
            </Tag>
          )}
        </View>
        {writable && (
          <IconButton
            icon="minus"
            outlined
            label={`Utiliser une unité : ${supply.name}`}
            disabled={supply.quantity === 0}
            onPress={() => move(-1)}
          />
        )}
        <Text
          style={s.quantity}
          accessibilityLabel={`Quantité : ${supply.quantity}`}
          accessibilityLiveRegion="polite"
        >
          {supply.quantity}
        </Text>
        {writable && (
          <IconButton
            icon="plus"
            outlined
            label={`Ajouter une unité : ${supply.name}`}
            onPress={() => move(1)}
          />
        )}
      </View>
      {writable && !editing && (
        <View style={s.actions}>
          <Button label="Modifier" hint={supply.name} onPress={() => setEditing(true)} />
          <Button
            label="Supprimer"
            hint={supply.name}
            onPress={() =>
              confirmDelete(supply.name, () => void client.mutate({ type: 'supply.delete', ...at }))
            }
          />
        </View>
      )}
      {editing && (
        <Form
          fields={supplyFields(supply)}
          submit="Enregistrer"
          onCancel={() => setEditing(false)}
          onSubmit={async (v) => {
            const { quantity, ...input } = readSupply(v);
            await client.mutate({
              type: 'supply.update',
              ...at,
              input: {
                ...input,
                expiresAt: input.expiresAt ?? null,
                daysPerUnit: input.daysPerUnit ?? null,
                // Inchangée, la quantité n'est pas envoyée : un autre appareil a pu la modifier.
                ...(quantity !== supply.quantity && { quantity }),
              },
            });
            setEditing(false);
          }}
        />
      )}
    </View>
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
              fields={[
                { name: 'name', label: 'Nom du sac', required: true },
                {
                  name: 'activity',
                  label: 'Activité',
                  type: 'choice',
                  options: options(BAG_ACTIVITIES, ACTIVITY_LABELS),
                },
              ]}
              submit="Créer le sac"
              onCancel={close}
              onSubmit={async (v) => {
                await client.mutate({
                  type: 'bag.create',
                  profileId,
                  tempId: client.newId(),
                  input: { name: v.name!, activity: v.activity as Bag['activity'], items: [] },
                });
                close();
              }}
            />
          )}
        </AddPanel>
      )}
      {bags.length === 0 ? (
        <Empty title="Aucun sac.">
          Créez un sac par activité, puis listez ce qu&apos;il doit contenir.
        </Empty>
      ) : (
        <>
          <Rows>
            {bags.map((bag) => (
              <BagRow key={bag.id} bag={bag} supplies={supplies} writable={writable} />
            ))}
          </Rows>
          <LinkButton label="Vérifier un sac avant de partir" href="/sacs/verification" />
        </>
      )}
    </>
  );
}

function BagRow({ bag, supplies, writable }: { bag: Bag; supplies: Supply[]; writable: boolean }) {
  const { s } = useStyles();
  const [adding, setAdding] = useState(false);
  const at = { profileId: bag.profileId, id: bag.id };
  const save = (items: Omit<Bag['items'][number], 'id'>[]) =>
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
    <View style={s.row}>
      <View style={s.rowHead}>
        <View style={s.flex}>
          <Text style={s.rowName}>{bag.name}</Text>
          <Text style={s.soft}>{ACTIVITY_LABELS[bag.activity]}</Text>
        </View>
        <Tag kind={bag.readiness.ready && bag.items.length > 0 ? 'ok' : 'soon'}>
          {bag.items.length === 0 ? 'Vide' : bag.readiness.ready ? 'Prêt' : 'Incomplet'}
        </Tag>
      </View>
      {bag.items.map((item) => (
        <View key={item.id} style={s.rowHead}>
          <Text style={[s.text, s.flex]}>
            {item.label}, {item.requiredQuantity}
          </Text>
          {writable && (
            <Button
              label="Retirer"
              hint={item.label}
              kind="link"
              onPress={() => void save(bag.items.filter((x) => x.id !== item.id))}
            />
          )}
        </View>
      ))}
      {writable && !adding && (
        <View style={s.actions}>
          <Button label="Ajouter un article" hint={bag.name} onPress={() => setAdding(true)} />
          <Button
            label="Supprimer"
            hint={bag.name}
            onPress={() =>
              confirmDelete(bag.name, () => void client.mutate({ type: 'bag.delete', ...at }))
            }
          />
        </View>
      )}
      {adding && (
        <Form
          fields={[
            {
              name: 'supply',
              label: 'Pris dans le stock (facultatif)',
              type: 'choice',
              options: [
                ['', 'Non relié au stock'],
                ...supplies.map((x) => [x.id, x.name] as const),
              ],
            },
            {
              name: 'label',
              label: "Nom de l'article",
              hint: 'Laissez vide pour reprendre le nom du consommable choisi.',
            },
            {
              name: 'quantity',
              label: 'Quantité à emporter',
              type: 'number',
              required: true,
              initial: '1',
            },
          ]}
          submit="Ajouter au sac"
          onCancel={() => setAdding(false)}
          onSubmit={async (v) => {
            const supply = supplies.find((x) => x.id === v.supply);
            const label = v.label || supply?.name;
            if (!label) throw new Error('Donnez un nom à l’article ou choisissez un consommable.');
            await save([
              ...bag.items,
              {
                label,
                requiredQuantity: Math.max(1, Number(v.quantity)),
                packedQuantity: 0,
                supplyItemId: supply?.id ?? null,
              },
            ]);
            setAdding(false);
          }}
        />
      )}
    </View>
  );
}

// --- Vérification des sacs ---

function ReadyCheck({ state, profileId, writable }: ScreenProps) {
  const { s, colors } = useStyles();
  const bags = listOf(state.tables, 'bag', profileId).filter((b) => b.items.length > 0);
  const canRefill = writable && client.canWrite(profileId, 'stocks');
  if (bags.length === 0) {
    return (
      <>
        <Empty title="Aucun sac à vérifier.">Commencez par lister le contenu d&apos;un sac.</Empty>
        <LinkButton label="Préparer la liste d'un sac" href="/sacs" />
      </>
    );
  }
  return bags.map((bag) => {
    const at = { profileId, id: bag.id };
    const stocked = bag.readiness.missing.some(
      (m) => m.supplyItemId && (state.tables.supply[m.supplyItemId]?.quantity ?? 0) > 0,
    );
    const hasLinked = bag.items.some((i) => i.supplyItemId && i.packedQuantity > 0);
    return (
      <Panel key={bag.id} title={bag.name}>
        <Progress
          done={bag.items.filter((i) => i.packedQuantity >= i.requiredQuantity).length}
          total={bag.items.length}
        >
          {bag.readiness.ready
            ? 'Tout est dans le sac. Vous pouvez partir.'
            : `Il manque : ${bag.readiness.missing.map((m) => `${m.label} (${m.missing})`).join(', ')}.`}
        </Progress>
        <View>
          {bag.items.map((item) => {
            const checked = item.packedQuantity >= item.requiredQuantity;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled: !writable }}
                disabled={!writable}
                onPress={() =>
                  void client.mutate({
                    type: 'bag.pack',
                    ...at,
                    itemId: item.id,
                    packedQuantity: checked ? 0 : item.requiredQuantity,
                  })
                }
                style={({ pressed }) => [s.check, pressed && s.pressed]}
              >
                <View style={[s.box, checked && s.boxOn]}>
                  {checked && <Icon name="check" color={colors.onAccent} />}
                </View>
                <Text style={[s.text, s.flex]}>
                  {item.label}, {item.packedQuantity} sur {item.requiredQuantity}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={s.soft}>
          {bag.lastCheckAt
            ? `Dernière vérification : ${formatMoment(bag.lastCheckAt)}`
            : 'Jamais vérifié'}
        </Text>
        {writable && (
          <View style={s.actions}>
            <Button
              label="Marquer comme vérifié"
              hint={bag.name}
              kind="primary"
              onPress={() => void client.mutate({ type: 'bag.check', ...at })}
            />
            {canRefill && stocked && (
              <ActionButton
                label="Compléter depuis le stock"
                hint={bag.name}
                onAction={async () => {
                  // Les cases cochées hors ligne doivent être connues avant de compléter.
                  await client.sync();
                  await client.online(
                    'POST',
                    `/v1/profiles/${profileId}/bags/${client.resolveId(bag.id)}/refill`,
                    { body: {} },
                  );
                }}
              />
            )}
            <MoreActions>
              <Button
                label="Vider : tout a servi"
                hint={bag.name}
                onPress={() =>
                  void client.mutate({ type: 'bag.reset', ...at, returnToStock: false })
                }
              />
              {canRefill && hasLinked && (
                <Button
                  label="Vider : remettre au stock"
                  hint={bag.name}
                  onPress={() =>
                    void client.mutate({ type: 'bag.reset', ...at, returnToStock: true })
                  }
                />
              )}
            </MoreActions>
          </View>
        )}
      </Panel>
    );
  });
}

// --- Rappels ---

function reminderFields(reminder?: Reminder): FieldSpec[] {
  const custom = reminder?.rrule && !REPEAT_OPTIONS.some((o) => o.value === reminder.rrule);
  return [
    { name: 'title', label: 'Titre', required: true, initial: reminder?.title },
    ...(reminder?.automatic
      ? []
      : [
          {
            name: 'kind',
            label: 'Type',
            type: 'choice' as const,
            options: options(REMINDER_KINDS, REMINDER_LABELS),
            initial: reminder?.kind ?? 'routine',
          },
        ]),
    {
      name: 'firstAt',
      label: 'Date et heure',
      type: 'datetime',
      required: true,
      initial: reminder?.firstAt ?? new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    },
    {
      name: 'rrule',
      label: 'Répétition',
      type: 'choice',
      options: [
        ...REPEAT_OPTIONS.map((o) => [o.value, o.label] as const),
        ...(custom ? [[reminder.rrule!, 'Récurrence personnalisée'] as const] : []),
      ],
      initial: reminder?.rrule ?? '',
    },
  ];
}

function Reminders({ state, profileId, writable }: ScreenProps) {
  const { s } = useStyles();
  const reminders = listOf(state.tables, 'reminder', profileId);
  return (
    <>
      {writable && (
        <AddPanel label="Ajouter un rappel">
          {(close) => (
            <Form
              fields={reminderFields()}
              submit="Créer le rappel"
              onCancel={close}
              onSubmit={async (v) => {
                await client.mutate({
                  type: 'reminder.create',
                  profileId,
                  tempId: client.newId(),
                  input: {
                    title: v.title!,
                    kind: v.kind as Reminder['kind'],
                    firstAt: v.firstAt!,
                    rrule: v.rrule || undefined,
                    active: true,
                  },
                });
                close();
              }}
            />
          )}
        </AddPanel>
      )}
      <Text style={s.soft}>
        Activez les notifications dans Réglages : vos rappels sonneront même sans réseau.
      </Text>
      {reminders.length === 0 ? (
        <Empty title="Aucun rappel.">
          Changement de capteur, rendez-vous, commande à passer : notez-le une fois.
        </Empty>
      ) : (
        <Rows>
          {reminders.map((r) => (
            <ReminderRow key={r.id} reminder={r} writable={writable} />
          ))}
        </Rows>
      )}
    </>
  );
}

function ReminderRow({ reminder: r, writable }: { reminder: Reminder; writable: boolean }) {
  const { s } = useStyles();
  const [editing, setEditing] = useState(false);
  const at = { profileId: r.profileId, id: r.id };
  const overdue = r.active && !r.rrule && new Date(r.firstAt) < new Date();
  return (
    <View style={s.row}>
      <View style={s.rowHead}>
        <View style={[s.flex, { gap: 2 }]}>
          <Text style={s.rowName}>{r.title}</Text>
          <Text style={s.soft}>
            {REMINDER_LABELS[r.kind]}, {repeatLabel(r.rrule).toLowerCase()}
            {r.automatic && ', créé par DiaBrain'}
          </Text>
          <Text style={s.soft}>
            {overdue
              ? `Prévu ${formatMoment(r.firstAt)}`
              : r.nextAt
                ? `Prochain : ${formatMoment(r.nextAt)}`
                : 'Terminé'}
          </Text>
        </View>
        {overdue && <Tag kind="soon">En retard</Tag>}
      </View>
      {writable && !editing && (
        <View style={s.actions}>
          <Button
            label={r.active ? (r.rrule ? 'Mettre en pause' : 'Marquer comme fait') : 'Réactiver'}
            hint={r.title}
            onPress={() =>
              void client.mutate({ type: 'reminder.update', ...at, input: { active: !r.active } })
            }
          />
          <Button label="Modifier" hint={r.title} onPress={() => setEditing(true)} />
          <Button
            label="Supprimer"
            hint={r.title}
            onPress={() =>
              confirmDelete(r.title, () => void client.mutate({ type: 'reminder.delete', ...at }))
            }
          />
        </View>
      )}
      {editing && (
        <Form
          fields={reminderFields(r)}
          submit="Enregistrer"
          onCancel={() => setEditing(false)}
          onSubmit={async (v) => {
            await client.mutate({
              type: 'reminder.update',
              ...at,
              input: {
                title: v.title!,
                firstAt: v.firstAt!,
                rrule: v.rrule || null,
                ...(!r.automatic && { kind: v.kind as Reminder['kind'] }),
              },
            });
            setEditing(false);
          }}
        />
      )}
    </View>
  );
}

// --- Voyages ---

const CHECK_LABELS = {
  ok: 'En ordre',
  missing: 'Manquant',
  expired: 'Expiré',
  'expires-during-trip': 'Expire pendant le voyage',
} as const;

function Trips({ state, profileId, writable }: ScreenProps) {
  const trips = listOf(state.tables, 'trip', profileId);
  return (
    <>
      {writable && (
        <AddPanel label="Ajouter un voyage">
          {(close) => (
            <Form
              fields={[
                { name: 'destination', label: 'Destination', required: true },
                { name: 'start', label: 'Départ', type: 'date', required: true },
                { name: 'end', label: 'Retour', type: 'date', required: true },
                {
                  name: 'spare',
                  label: 'Unités de réserve par consommable',
                  type: 'number',
                  required: true,
                  initial: '0',
                },
                {
                  name: 'timezone',
                  label: 'Le voyage change de fuseau horaire',
                  type: 'switch',
                  initial: 'false',
                },
              ]}
              submit="Créer le voyage"
              onCancel={close}
              onSubmit={async (v) => {
                const [startDate, endDate] = [dayOf(v.start)!, dayOf(v.end)!];
                if (endDate < startDate)
                  throw new Error('La date de retour doit suivre la date de départ.');
                await client.mutate({
                  type: 'trip.create',
                  profileId,
                  tempId: client.newId(),
                  input: {
                    destination: v.destination!,
                    startDate,
                    endDate,
                    spareUnits: Number(v.spare),
                    timezoneChange: v.timezone === 'true',
                  },
                });
                close();
              }}
            />
          )}
        </AddPanel>
      )}
      {trips.length === 0 ? (
        <Empty title="Aucun voyage.">
          Indiquez les dates : DiaBrain compte les unités à emporter à partir de votre stock.
        </Empty>
      ) : (
        trips.map((trip) => (
          <TripPanel key={trip.id} trip={trip} state={state} writable={writable} />
        ))
      )}
    </>
  );
}

function TripPanel({ trip, state, writable }: { trip: Trip; state: State; writable: boolean }) {
  const { s } = useStyles();
  const plan = planTrip(state.tables, trip);
  const at = { profileId: trip.profileId, id: trip.id };
  return (
    <Panel title={trip.destination}>
      <Text style={s.soft}>
        Du {formatDay(trip.startDate)} au {formatDay(trip.endDate)}, {trip.days}{' '}
        {trip.days > 1 ? 'jours' : 'jour'}
      </Text>
      <Rows>
        {plan.lines.map((l) => (
          <View key={l.supplyItemId} style={s.row}>
            <Text style={s.rowName}>{l.name}</Text>
            <Text style={s.soft}>
              {l.needed} à emporter{l.shortfall > 0 && `, il en manque ${l.shortfall}`}
              {l.expiresDuringTrip && ', une partie périme pendant le voyage'}
            </Text>
          </View>
        ))}
        {plan.checks.map((check) => (
          <View key={check.id} style={[s.row, s.rowHead]}>
            <Text style={[s.rowName, s.flex]}>{check.label}</Text>
            <Tag kind={check.status === 'ok' ? 'ok' : 'soon'}>{CHECK_LABELS[check.status]}</Tag>
          </View>
        ))}
      </Rows>
      {plan.unplanned.length > 0 && (
        <Text style={s.soft}>
          Sans durée d&apos;usage, à compter vous-même :{' '}
          {plan.unplanned.map((u) => u.name).join(', ')}.
        </Text>
      )}
      {plan.notes.map((n) => (
        <Text key={n} style={s.soft}>
          {n}
        </Text>
      ))}
      {writable && (
        <View style={s.actions}>
          <ActionButton
            label={trip.bagId ? 'Mettre à jour le sac de voyage' : 'Créer le sac de voyage'}
            onAction={async () => {
              await client.sync();
              await client.online(
                'POST',
                `/v1/profiles/${trip.profileId}/trips/${client.resolveId(trip.id)}/prepare`,
                { body: {} },
              );
            }}
          />
          <Button
            label="Supprimer"
            hint={trip.destination}
            onPress={() =>
              confirmDelete(
                trip.destination,
                () => void client.mutate({ type: 'trip.delete', ...at }),
              )
            }
          />
        </View>
      )}
    </Panel>
  );
}

// --- Coffre-fort ---

interface PickedFile {
  uri: string;
  name: string;
  mimeType: string;
}

const VAULT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'];

async function takePhoto(): Promise<PickedFile | null> {
  const { granted } = await ImagePicker.requestCameraPermissionsAsync();
  if (!granted) {
    throw new Error("Autorisez l'appareil photo dans les réglages du téléphone, puis réessayez.");
  }
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
  const asset = result.assets?.[0];
  return asset
    ? { uri: asset.uri, name: 'Photo prise', mimeType: asset.mimeType ?? 'image/jpeg' }
    : null;
}

async function pickFile(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: VAULT_TYPES,
    copyToCacheDirectory: true,
  });
  const asset = result.assets?.[0];
  return asset
    ? { uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? 'application/pdf' }
    : null;
}

async function upload(base: string, file: PickedFile, v: FormValues) {
  const body = await (await fetch(file.uri)).blob();
  const { document, upload: target } = await client.online<{
    document: { id: string };
    upload: { url: string; headers: Record<string, string> };
  }>('POST', base, {
    body: {
      title: v.title,
      kind: v.kind,
      expiresAt: dayOf(v.expiresAt),
      tags: [],
      mimeType: file.mimeType,
      sizeBytes: body.size,
    },
  });
  const sent = await fetch(target.url, { method: 'PUT', headers: target.headers, body }).catch(
    () => null,
  );
  if (!sent?.ok) throw new Error("Le fichier n'a pas pu être envoyé. Réessayez.");
  await client.online('POST', `${base}/${document.id}/complete`, { body: {} });
}

function Vault({ state, profileId, writable }: ScreenProps) {
  const { s } = useStyles();
  const [file, setFile] = useState<PickedFile | null>(null);
  const documents = listOf(state.tables, 'document', profileId);
  const base = `/v1/profiles/${profileId}/vault/documents`;
  return (
    <>
      {writable && !file && (
        <View style={s.actions}>
          <ActionButton
            label="Photographier un document"
            kind="primary"
            icon="camera"
            onAction={async () => setFile(await takePhoto())}
          />
          <ActionButton
            label="Choisir un fichier"
            onAction={async () => setFile(await pickFile())}
          />
        </View>
      )}
      {file && (
        <Panel title="Ajouter un document">
          <Text style={s.soft}>
            {file.name}. 20 Mo au maximum. L&apos;envoi demande une connexion.
          </Text>
          <Form
            fields={[
              { name: 'title', label: 'Titre', required: true },
              {
                name: 'kind',
                label: 'Type',
                type: 'choice',
                options: options(Object.keys(DOCUMENT_LABELS) as DocumentKind[], DOCUMENT_LABELS),
              },
              { name: 'expiresAt', label: "Valable jusqu'au (facultatif)", type: 'date' },
            ]}
            submit="Envoyer le document"
            onCancel={() => setFile(null)}
            onSubmit={async (v) => {
              await upload(base, file, v);
              setFile(null);
            }}
          />
        </Panel>
      )}
      {documents.length === 0 ? (
        <Empty title="Aucun document.">Rangez ici ordonnances, certificats et PAI.</Empty>
      ) : (
        <Rows>
          {documents.map((doc) => {
            const expiry = expiryStatus(doc.expiresAt ? new Date(doc.expiresAt) : null);
            return (
              <View key={doc.id} style={s.row}>
                <Text style={s.rowName}>{doc.title}</Text>
                <Text style={s.soft}>
                  {DOCUMENT_LABELS[doc.kind]}
                  {doc.expiresAt && `, valable jusqu'au ${formatDay(doc.expiresAt)}`}
                </Text>
                {doc.processing.status !== 'ready' && (
                  <Tag kind="soon">
                    {doc.processing.status === 'rejected' ? 'Refusé' : 'Vérification en cours'}
                  </Tag>
                )}
                {(expiry === 'expired' || expiry === 'expiring-soon') && (
                  <Tag kind={expiry === 'expired' ? 'urgent' : 'soon'}>{EXPIRY_LABELS[expiry]}</Tag>
                )}
                <View style={s.actions}>
                  {doc.processing.status !== 'rejected' && (
                    <ActionButton
                      label="Ouvrir"
                      hint={doc.title}
                      onAction={async () => {
                        const { url } = await client.online<{ url: string }>(
                          'GET',
                          `${base}/${doc.id}/download`,
                        );
                        await Linking.openURL(url);
                      }}
                    />
                  )}
                  {writable && (
                    <ActionButton
                      label="Supprimer"
                      hint={doc.title}
                      onAction={() =>
                        new Promise<void>((resolve, reject) => {
                          confirmDelete(doc.title, () => {
                            client
                              .online('DELETE', `${base}/${doc.id}`)
                              .then(() => resolve(), reject);
                          });
                          // Le bouton reste utilisable si la suppression est annulée.
                          setTimeout(resolve, 0);
                        })
                      }
                    />
                  )}
                </View>
              </View>
            );
          })}
        </Rows>
      )}
    </>
  );
}

// --- Carte d'urgence ---

const CONTACT_SLOTS = [0, 1, 2] as const;
const lines = (value: string | undefined) =>
  (value ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

function cardFields(card: EmergencyCard | undefined, firstName: string | undefined): FieldSpec[] {
  const area = { multiline: true, maxLength: 2000 } as const;
  return [
    {
      name: 'displayName',
      label: 'Nom affiché',
      required: true,
      initial: card?.displayName ?? firstName,
    },
    {
      name: 'equipment',
      label: 'Matériel porté',
      hint: 'Un par ligne : pompe, capteur.',
      initial: card?.equipment.join('\n'),
      input: area,
    },
    {
      name: 'allergies',
      label: 'Allergies',
      hint: 'Une par ligne.',
      initial: card?.allergies.join('\n'),
      input: area,
    },
    {
      name: 'instructions',
      label: 'Consignes pour la personne qui aide',
      hint: 'Écrites par vous, affichées telles quelles.',
      initial: card?.instructions,
      input: area,
    },
    ...CONTACT_SLOTS.flatMap((i): FieldSpec[] => {
      const contact = card?.contacts[i];
      return [
        { name: `name-${i}`, label: `Contact ${i + 1} : nom`, initial: contact?.name },
        {
          name: `relationship-${i}`,
          label: `Contact ${i + 1} : lien (facultatif)`,
          initial: contact?.relationship,
        },
        {
          name: `phone-${i}`,
          label: `Contact ${i + 1} : téléphone`,
          initial: contact?.phone,
          input: { keyboardType: 'phone-pad', maxLength: 30 },
        },
      ];
    }),
  ];
}

function Emergency({ state, profileId, writable }: ScreenProps) {
  const { s } = useStyles();
  const [editing, setEditing] = useState(false);
  const card = state.tables['emergency-card'][profileId];
  if (editing || (!card && writable)) {
    return (
      <Form
        fields={cardFields(card, state.scope.find((x) => x.profileId === profileId)?.firstName)}
        submit="Enregistrer la carte"
        onCancel={card ? () => setEditing(false) : undefined}
        onSubmit={async (v) => {
          const contacts = CONTACT_SLOTS.map((i) => ({
            name: v[`name-${i}`]!,
            relationship: v[`relationship-${i}`] || undefined,
            phone: v[`phone-${i}`]!,
          })).filter((c) => c.name && c.phone);
          await client.mutate({
            type: 'card.put',
            profileId,
            input: {
              displayName: v.displayName!,
              condition: 'Diabète de type 1',
              allergies: lines(v.allergies),
              equipment: lines(v.equipment),
              contacts: [
                ...contacts,
                // Au-delà des champs affichés, les contacts déjà enregistrés sont conservés.
                ...(card?.contacts.slice(CONTACT_SLOTS.length) ?? []).map((c) => ({
                  name: c.name,
                  phone: c.phone,
                  relationship: c.relationship ?? undefined,
                })),
              ],
              instructions: v.instructions || undefined,
            },
          });
          setEditing(false);
        }}
      />
    );
  }
  if (!card) return <Empty title="Pas de carte.">La carte n&apos;a pas encore été remplie.</Empty>;
  return (
    <>
      <View style={s.night}>
        <Text style={s.nightName}>{card.displayName}.</Text>
        <Text style={s.nightText}>{card.condition}</Text>
        {card.instructions && <Text style={s.nightText}>{card.instructions}</Text>}
        {card.contacts.map((c) => (
          <Button
            key={`${c.name}${c.phone}`}
            kind="inverse"
            icon="phone"
            label={`Appeler ${c.name}${c.relationship ? ` (${c.relationship})` : ''}\n${c.phone}`}
            onPress={() => void Linking.openURL(`tel:${c.phone.replace(/[^\d+]/g, '')}`)}
          />
        ))}
        {card.equipment.length > 0 && (
          <View>
            <Text style={s.onNightSoft}>Matériel porté</Text>
            <Text style={s.nightText}>{card.equipment.join(', ')}</Text>
          </View>
        )}
        <View>
          <Text style={s.onNightSoft}>Allergies</Text>
          <Text style={s.nightText}>
            {card.allergies.length > 0 ? card.allergies.join(', ') : 'Aucune indiquée'}
          </Text>
        </View>
      </View>
      <Text style={s.soft}>
        Enregistrée sur ce téléphone : elle s&apos;ouvre sans réseau. Mise à jour le{' '}
        {formatMoment(card.updatedAt)}.
      </Text>
      {writable && <Button label="Modifier la carte" onPress={() => setEditing(true)} />}
    </>
  );
}

const BODIES: Record<ScreenId, (props: ScreenProps) => ReactNode> = {
  'my-brain': MyBrain,
  stocks: Stocks,
  'smart-bags': Bags,
  'ready-check': ReadyCheck,
  reminders: Reminders,
  'dia-travel': Trips,
  'dia-vault': Vault,
  'emergency-card': Emergency,
};
