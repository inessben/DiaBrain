import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { router, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type PressableProps,
  type TextInputProps,
} from 'react-native';
import type { FeatureId } from '@diabrain/core';
import { errorText } from '../lib/diabrain';
import { type as t, usePalette, type Palette } from '../theme';
import { FeatureIcon, Icon, type IconName } from './icons';

/** `urgent` ouvre la carte d'urgence, `inverse` se pose dessus, `danger` confirme un effacement. */
type Kind = 'primary' | 'quiet' | 'urgent' | 'inverse' | 'danger' | 'link';

export const useStyles = () => {
  const { colors, dark } = usePalette();
  return { s: dark ? darkStyles(colors) : lightStyles(colors), colors };
};

export function Title({ children, onNight }: { children: ReactNode; onNight?: boolean }) {
  const { s } = useStyles();
  return (
    <Text style={[s.title, onNight && s.onNight]} accessibilityRole="header">
      {children}.
    </Text>
  );
}

export function Subtitle({ children }: { children: ReactNode }) {
  const { s } = useStyles();
  return (
    <Text style={s.subtitle} accessibilityRole="header">
      {children}
    </Text>
  );
}

const inkOf = (c: Palette, kind: Kind) =>
  ({
    primary: c.onAccent,
    quiet: c.ink,
    urgent: c.paper,
    inverse: '#0b1a38',
    danger: c.onError,
    link: c.accent,
  })[kind];

function ButtonBody({
  label,
  kind,
  icon,
  busy,
}: {
  label: string;
  kind: Kind;
  icon?: IconName;
  busy?: boolean;
}) {
  const { s, colors } = useStyles();
  const color = inkOf(colors, kind);
  return (
    <>
      {busy ? <ActivityIndicator color={color} /> : icon && <Icon name={icon} color={color} />}
      <Text style={[s.buttonText, kind === 'link' && s.underline, { color }]}>
        {busy ? 'Un instant' : label}
      </Text>
    </>
  );
}

export function Button({
  label,
  hint,
  kind = 'quiet',
  icon,
  disabled,
  busy,
  expanded,
  onPress,
}: {
  label: string;
  /** Ce que vise l'action, pour un lecteur d'écran quand le libellé seul est ambigu. */
  hint?: string;
  kind?: Kind;
  icon?: IconName;
  disabled?: boolean;
  /** Attente du réseau : le bouton le montre et ne se rappuie pas. */
  busy?: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  const { s } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint ? `${label}, ${hint}` : label}
      accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy, expanded }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [s.button, s[kind], pressed && s.pressed, disabled && s.disabled]}
    >
      <ButtonBody label={label} kind={kind} icon={icon} busy={busy} />
    </Pressable>
  );
}

/** Bouton sans texte visible : `label` est lu par les lecteurs d'écran. */
export function IconButton({
  icon,
  label,
  outlined,
  disabled,
  onPress,
}: {
  icon: IconName;
  label: string;
  outlined?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { s, colors } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.iconButton,
        outlined && s.quiet,
        pressed && s.pressed,
        pressed && s.rowPressed,
        disabled && s.disabled,
      ]}
    >
      <Icon name={icon} color={colors.ink} />
    </Pressable>
  );
}

/**
 * Lien vers un écran. `Link asChild` perd les styles calculés à l'appui : la navigation passe
 * donc par le routeur.
 */
export function LinkPressable({ href, ...props }: { href: Href } & PressableProps) {
  return <Pressable accessibilityRole="link" onPress={() => router.push(href)} {...props} />;
}

export function LinkButton({
  label,
  href,
  kind = 'quiet',
  icon,
}: {
  label: string;
  href: Href;
  kind?: Kind;
  icon?: IconName;
}) {
  const { s } = useStyles();
  return (
    <LinkPressable href={href} style={({ pressed }) => [s.button, s[kind], pressed && s.pressed]}>
      <ButtonBody label={label} kind={kind} icon={icon} />
    </LinkPressable>
  );
}

/** Ligne qui mène à un écran : toute la largeur se touche. */
export function LinkRow({
  label,
  detail,
  note,
  feature,
  href,
}: {
  label: string;
  detail?: string;
  /** Information courte à droite, par exemple l'offre. */
  note?: string;
  feature?: FeatureId;
  href: Href;
}) {
  const { s, colors } = useStyles();
  return (
    <LinkPressable href={href} style={({ pressed }) => [s.linkRow, pressed && s.rowPressed]}>
      {feature && <FeatureIcon id={feature} color={colors.ink} />}
      <View style={s.flex}>
        <Text style={s.rowName}>{label}</Text>
        {detail && <Text style={s.soft}>{detail}</Text>}
      </View>
      {note && <Text style={s.soft}>{note}</Text>}
      <Icon name="next" color={colors.accent} />
    </LinkPressable>
  );
}

/** Action en ligne : attente et erreur affichées sous le bouton. */
export function ActionButton({
  label,
  hint,
  kind,
  icon,
  onAction,
}: {
  label: string;
  hint?: string;
  kind?: Kind;
  icon?: IconName;
  onAction: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <Button
        label={label}
        hint={hint}
        kind={kind}
        icon={icon}
        busy={busy}
        onPress={() => {
          setBusy(true);
          setError('');
          onAction()
            .catch((err: unknown) => setError(errorText(err)))
            .finally(() => setBusy(false));
        }}
      />
      {!!error && <Notice error>{error}</Notice>}
    </>
  );
}

export function confirmDelete(what: string, onConfirm: () => void) {
  Alert.alert(`Supprimer « ${what} » ?`, undefined, [
    { text: 'Garder', style: 'cancel' },
    { text: 'Supprimer', style: 'destructive', onPress: onConfirm },
  ]);
}

export function Notice({ children, error }: { children: ReactNode; error?: boolean }) {
  const { s, colors } = useStyles();
  return (
    <View
      style={[s.notice, error && s.noticeError]}
      accessibilityRole={error ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
    >
      {error && <Icon name="warning" color={colors.error} />}
      <Text style={[s.text, s.flex]}>{children}</Text>
    </View>
  );
}

/** Avancement vers un but, en encre : la barre ne se touche pas. */
export function Progress({
  done,
  total,
  children,
}: {
  done: number;
  total: number;
  children: ReactNode;
}) {
  const { s, colors } = useStyles();
  const complete = done >= total;
  return (
    <View style={{ gap: 12 }}>
      <View style={s.rowHead}>
        {complete && <Icon name="done" color={colors.ink} />}
        <Text style={[complete ? s.label : s.text, s.flex]} accessibilityLiveRegion="polite">
          {children}
        </Text>
      </View>
      <View
        style={s.track}
        accessible
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: total, now: done, text: `${done} sur ${total}` }}
      >
        <View style={[s.trackFill, { width: `${(100 * done) / total}%` }]} />
      </View>
    </View>
  );
}

/** Actions rares, repliées : l'action principale reste seule en vue. */
export function MoreActions({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        label="Autres actions"
        icon={open ? 'close' : 'open'}
        expanded={open}
        onPress={() => setOpen((v) => !v)}
      />
      {open && children}
    </>
  );
}

export function Panel({ title, children }: { title?: string; children: ReactNode }) {
  const { s } = useStyles();
  return (
    <View style={s.panel}>
      {title && <Subtitle>{title}</Subtitle>}
      {children}
    </View>
  );
}

export function Empty({ title, children }: { title: string; children: string }) {
  const { s } = useStyles();
  return (
    <View style={s.empty}>
      <Text style={s.subtitle}>{title}</Text>
      <Text style={s.soft}>{children}</Text>
    </View>
  );
}

export function Loading() {
  const { colors } = useStyles();
  return <ActivityIndicator color={colors.ink} accessibilityLabel="Chargement" />;
}

/** Une étiquette informe et ne se touche pas : neutre, pleine quand c'est urgent. */
export function Tag({ kind, children }: { kind: 'urgent' | 'soon' | 'ok'; children: string }) {
  const { s, colors } = useStyles();
  const [font, backgroundColor, color] = {
    urgent: [t.strong, colors.ink, colors.paper] as const,
    soon: [t.strong, colors.tintStrong, colors.ink] as const,
    ok: [t.text, colors.tint, colors.inkSoft] as const,
  }[kind];
  return (
    <View style={[s.tag, { backgroundColor }]}>
      <Text style={[font, { color }]}>{children}</Text>
    </View>
  );
}

export function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [value: string, label: string])[];
  value: string;
  onChange: (value: string) => void;
}) {
  const { s } = useStyles();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={s.chips}>
      {options.map(([id, text]) => {
        const checked = id === value;
        return (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityState={{ checked }}
            onPress={() => onChange(id)}
            style={({ pressed }) => [s.chip, checked && s.chipOn, pressed && s.pressed]}
          >
            <Text style={[s.chipText, checked && s.chipTextOn]}>{text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const { s, colors } = useStyles();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      onPress={() => onChange(!value)}
      style={s.toggle}
    >
      <Text style={[s.text, s.flex]}>{label}</Text>
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
        <Switch
          value={value}
          thumbColor={value ? colors.onAccent : '#ffffff'}
          trackColor={{ true: colors.accent, false: colors.field }}
        />
      </View>
    </Pressable>
  );
}

// --- Formulaires décrits par leurs champs ---

export type FormValues = Record<string, string>;

export interface FieldSpec {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'datetime' | 'choice' | 'switch';
  options?: readonly (readonly [value: string, label: string])[];
  hint?: string;
  required?: boolean;
  initial?: string | null;
  input?: TextInputProps;
}

/** Dates gardées en ISO dans les valeurs du formulaire ; champ vide : aucune date. */
function DateField({
  label,
  time,
  required,
  value,
  onChange,
}: {
  label: string;
  time: boolean;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const date = value ? new Date(value) : new Date();
  const text = value
    ? new Intl.DateTimeFormat('fr-FR', {
        dateStyle: 'long',
        ...(time && { timeStyle: 'short' }),
      }).format(date)
    : 'Aucune date';

  // Android : les boîtes de dialogue du système, jour puis heure.
  function pickAndroid() {
    DateTimePickerAndroid.open({
      value: date,
      mode: 'date',
      onChange: (event, day) => {
        if (event.type !== 'set' || !day) return;
        if (!time) return onChange(day.toISOString());
        const chosen = new Date(day);
        chosen.setHours(date.getHours(), date.getMinutes(), 0, 0);
        DateTimePickerAndroid.open({
          value: chosen,
          mode: 'time',
          is24Hour: true,
          onChange: (e, hour) => {
            if (e.type === 'set' && hour) onChange(hour.toISOString());
          },
        });
      },
    });
  }

  return (
    <View style={{ gap: 8 }}>
      <Button
        label={text}
        hint={label}
        onPress={() => {
          if (Platform.OS === 'android') return pickAndroid();
          if (!value) onChange(date.toISOString());
          setOpen((v) => !v);
        }}
      />
      {open && (
        <DateTimePicker
          value={date}
          mode={time ? 'datetime' : 'date'}
          display="spinner"
          locale="fr-FR"
          onChange={(_, next) => next && onChange(next.toISOString())}
        />
      )}
      {!required && !!value && (
        <Button
          label="Retirer la date"
          onPress={() => {
            setOpen(false);
            onChange('');
          }}
        />
      )}
    </View>
  );
}

export function Form({
  fields,
  submit,
  kind = 'primary',
  onSubmit,
  onCancel,
}: {
  fields: readonly FieldSpec[];
  submit: string;
  kind?: Kind;
  onSubmit: (values: FormValues) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const { s, colors } = useStyles();
  const [values, setValues] = useState<FormValues>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.initial ?? f.options?.[0]?.[0] ?? ''])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(false);
  const set = (name: string) => (value: string) => setValues((v) => ({ ...v, [name]: value }));

  async function send() {
    const missing = fields.find((f) => f.required && !values[f.name]?.trim());
    if (missing) return setError(`À remplir : ${missing.label}.`);
    setBusy(true);
    setError('');
    try {
      await onSubmit(
        Object.fromEntries(
          Object.entries(values).map(([k, v]) => [k, k === 'password' ? v : v.trim()]),
        ),
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.form}>
      {fields.map((f) => {
        const value = values[f.name] ?? '';
        if (f.type === 'switch') {
          return (
            <Toggle
              key={f.name}
              label={f.label}
              value={value === 'true'}
              onChange={(v) => set(f.name)(String(v))}
            />
          );
        }
        return (
          <View key={f.name} style={s.field}>
            <Text style={s.label}>{f.label}</Text>
            {f.type === 'choice' ? (
              <Choice label={f.label} options={f.options!} value={value} onChange={set(f.name)} />
            ) : f.type === 'date' || f.type === 'datetime' ? (
              <DateField
                label={f.label}
                time={f.type === 'datetime'}
                required={f.required}
                value={value}
                onChange={set(f.name)}
              />
            ) : (
              <View>
                <TextInput
                  accessibilityLabel={f.label}
                  accessibilityHint={f.hint}
                  value={value}
                  onChangeText={
                    f.type === 'number' ? (v) => set(f.name)(v.replace(/\D/g, '')) : set(f.name)
                  }
                  keyboardType={f.type === 'number' ? 'number-pad' : undefined}
                  selectionColor={colors.accent}
                  maxLength={200}
                  {...f.input}
                  secureTextEntry={f.input?.secureTextEntry && !visible}
                  style={[
                    s.input,
                    f.input?.multiline && s.multiline,
                    f.input?.secureTextEntry && s.inputWithButton,
                  ]}
                />
                {f.input?.secureTextEntry && (
                  <View style={s.inputButton}>
                    <IconButton
                      icon={visible ? 'hide' : 'show'}
                      label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      onPress={() => setVisible((v) => !v)}
                    />
                  </View>
                )}
              </View>
            )}
            {f.hint && <Text style={s.soft}>{f.hint}</Text>}
          </View>
        );
      })}
      {!!error && <Notice error>{error}</Notice>}
      <View style={{ gap: 12 }}>
        <Button label={submit} kind={kind} busy={busy} onPress={() => void send()} />
        {onCancel && <Button label="Annuler" onPress={onCancel} />}
      </View>
    </View>
  );
}

/** Ce qui se presse est arrondi ; ce qui se lit ou se remplit garde des angles (DESIGN.md). */
const PILL = 999;

const make = (c: Palette) =>
  StyleSheet.create({
    title: { ...t.title, color: c.ink },
    onNight: { color: c.onNight },
    onNightSoft: { ...t.text, color: c.onNightSoft },
    subtitle: { ...t.subtitle, color: c.ink },
    text: { ...t.text, color: c.ink },
    soft: { ...t.text, color: c.inkSoft },
    flex: { flex: 1 },
    button: {
      minHeight: 52,
      paddingHorizontal: 22,
      paddingVertical: 10,
      borderRadius: PILL,
      borderWidth: 1,
      borderColor: 'transparent',
      flexDirection: 'row',
      gap: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primary: { backgroundColor: c.accent },
    quiet: { borderColor: c.field },
    urgent: { backgroundColor: c.ink },
    inverse: { backgroundColor: '#ffffff' },
    danger: { backgroundColor: c.error },
    link: { alignSelf: 'flex-start', minHeight: 48, paddingHorizontal: 0 },
    // Sans animation : la réponse au toucher est visible dès le contact.
    pressed: { opacity: 0.75, transform: [{ scale: 0.97 }] },
    disabled: { opacity: 0.5 },
    buttonText: { ...t.strong, flexShrink: 1, textAlign: 'center' },
    underline: { textDecorationLine: 'underline' },
    iconButton: {
      width: 48,
      height: 48,
      borderRadius: PILL,
      borderWidth: 1,
      borderColor: 'transparent',
      alignItems: 'center',
      justifyContent: 'center',
    },
    notice: {
      flexDirection: 'row',
      gap: 12,
      padding: 20,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.tint,
      backgroundColor: c.tint,
    },
    noticeError: { backgroundColor: c.surface, borderColor: c.error },
    panel: {
      padding: 24,
      borderRadius: 24,
      backgroundColor: c.surface,
      gap: 20,
      boxShadow: c.shadow,
    },
    empty: { paddingVertical: 24, gap: 8 },
    tag: { alignSelf: 'flex-start', paddingVertical: 2, paddingHorizontal: 12, borderRadius: 12 },
    track: { height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: c.tintStrong },
    trackFill: { height: 8, borderRadius: 4, backgroundColor: c.ink },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    chip: {
      minHeight: 48,
      justifyContent: 'center',
      paddingHorizontal: 18,
      borderRadius: PILL,
      borderWidth: 1,
      borderColor: c.field,
    },
    chipOn: { backgroundColor: c.accent, borderColor: c.accent },
    chipText: { ...t.text, color: c.ink },
    chipTextOn: { color: c.onAccent },
    toggle: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 16 },
    form: { gap: 24 },
    field: { gap: 8 },
    label: { ...t.strong, color: c.ink },
    input: {
      ...t.text,
      // Une hauteur de ligne décale le texte des champs sur iOS.
      lineHeight: undefined,
      minHeight: 52,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderWidth: 1,
      borderColor: c.field,
      borderRadius: 12,
      backgroundColor: c.surface,
      color: c.ink,
    },
    inputWithButton: { paddingRight: 56 },
    inputButton: { position: 'absolute', right: 2, top: 2 },
    multiline: { minHeight: 104, textAlignVertical: 'top' },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' },
    rows: {},
    row: { paddingVertical: 24, gap: 16, borderBottomWidth: 1, borderBottomColor: c.line },
    rowHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
    rowPressed: { backgroundColor: c.tintStrong },
    rowName: { ...t.strong, color: c.ink },
    linkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
      minHeight: 64,
      marginHorizontal: -12,
      paddingHorizontal: 12,
      paddingVertical: 16,
      borderRadius: 12,
    },
    quantity: {
      ...t.subtitle,
      minWidth: 36,
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
      color: c.ink,
    },
    check: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 16 },
    box: {
      width: 26,
      height: 26,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: c.field,
      alignItems: 'center',
      justifyContent: 'center',
    },
    boxOn: { backgroundColor: c.accent, borderColor: c.accent },
    night: { padding: 28, borderRadius: 24, backgroundColor: c.night, gap: 24 },
    nightName: { ...t.title, color: c.onNight },
    nightText: { ...t.subtitle, color: c.onNight },
  });

// Les styles ne dépendent que du thème : une feuille par thème, créée une fois.
const once = () => {
  let sheet: ReturnType<typeof make> | undefined;
  return (c: Palette) => (sheet ??= make(c));
};
const lightStyles = once();
const darkStyles = once();
