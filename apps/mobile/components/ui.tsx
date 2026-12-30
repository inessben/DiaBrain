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
import { errorText } from '../lib/diabrain';
import { usePalette, type Palette } from '../theme';

type Kind = 'primary' | 'quiet' | 'urgent';

export const useStyles = () => {
  const { colors, dark } = usePalette();
  return { s: dark ? darkStyles(colors) : lightStyles(colors), colors };
};

export function Title({ children, onNight }: { children: ReactNode; onNight?: boolean }) {
  const { s } = useStyles();
  return (
    <Text style={[s.title, onNight && s.onNight]} accessibilityRole="header">
      {children}
      <Text style={onNight ? s.dotNight : s.dot}>.</Text>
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

export function Button({
  label,
  hint,
  kind = 'quiet',
  disabled,
  onPress,
}: {
  label: string;
  /** Ce que vise l'action, pour un lecteur d'écran quand le libellé seul est ambigu. */
  hint?: string;
  kind?: Kind;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { s } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint ? `${label}, ${hint}` : label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, s[kind], pressed && s.pressed, disabled && s.disabled]}
    >
      <Text style={[s.buttonText, s[`${kind}Text`]]}>{label}</Text>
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
}: {
  label: string;
  href: Href;
  kind?: Kind;
}) {
  const { s } = useStyles();
  return (
    <LinkPressable href={href} style={({ pressed }) => [s.button, s[kind], pressed && s.pressed]}>
      <Text style={[s.buttonText, s[`${kind}Text`]]}>{label}</Text>
    </LinkPressable>
  );
}

/** Action en ligne : attente et erreur affichées sous le bouton. */
export function ActionButton({
  label,
  hint,
  kind,
  onAction,
}: {
  label: string;
  hint?: string;
  kind?: Kind;
  onAction: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <Button
        label={busy ? 'Un instant' : label}
        hint={hint}
        kind={kind}
        disabled={busy}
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
  const { s } = useStyles();
  return (
    <View
      style={[s.notice, error && s.noticeError]}
      accessibilityRole={error ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
    >
      <Text style={s.text}>{children}</Text>
    </View>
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
      <Text style={s.emptyTitle}>{title}</Text>
      <Text style={s.soft}>{children}</Text>
    </View>
  );
}

export function Loading() {
  const { colors } = useStyles();
  return <ActivityIndicator color={colors.blue} accessibilityLabel="Chargement" />;
}

export function Tag({ kind, children }: { kind: 'urgent' | 'soon' | 'ok'; children: string }) {
  const { colors } = useStyles();
  const color = { urgent: colors.urgentText, soon: colors.plus, ok: colors.blue }[kind];
  return (
    <Text
      style={{
        alignSelf: 'flex-start',
        paddingVertical: 3,
        paddingHorizontal: 10,
        borderWidth: 2,
        borderColor: color,
        borderRadius: 8,
        color,
        fontWeight: '700',
        fontSize: 14,
      }}
    >
      {children}
    </Text>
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
          thumbColor="#ffffff"
          trackColor={{ true: colors.blue, false: colors.inkSoft }}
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
              <TextInput
                accessibilityLabel={f.label}
                accessibilityHint={f.hint}
                value={value}
                onChangeText={
                  f.type === 'number' ? (v) => set(f.name)(v.replace(/\D/g, '')) : set(f.name)
                }
                keyboardType={f.type === 'number' ? 'number-pad' : undefined}
                selectionColor={colors.blue}
                maxLength={200}
                {...f.input}
                style={[s.input, f.input?.multiline && s.multiline]}
              />
            )}
            {f.hint && <Text style={s.soft}>{f.hint}</Text>}
          </View>
        );
      })}
      {!!error && <Notice error>{error}</Notice>}
      <View style={s.actions}>
        <Button
          label={busy ? 'Un instant' : submit}
          kind={kind}
          disabled={busy}
          onPress={() => void send()}
        />
        {onCancel && <Button label="Annuler" onPress={onCancel} />}
      </View>
    </View>
  );
}

const make = (c: Palette) =>
  StyleSheet.create({
    title: { fontSize: 34, lineHeight: 37, fontWeight: '800', letterSpacing: -1, color: c.ink },
    dot: { color: c.accent },
    dotNight: { color: c.nightAccent },
    onNight: { color: c.onNight },
    onNightSoft: { color: c.onNightSoft },
    subtitle: {
      fontSize: 22,
      lineHeight: 27,
      fontWeight: '800',
      letterSpacing: -0.5,
      color: c.ink,
    },
    text: { fontSize: 16, lineHeight: 23, color: c.ink },
    soft: { fontSize: 15, lineHeight: 21, color: c.inkSoft },
    flex: { flex: 1 },
    button: {
      minHeight: 48,
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 999,
      borderWidth: 2,
      borderColor: 'transparent',
      alignItems: 'center',
      justifyContent: 'center',
    },
    primary: { backgroundColor: c.blue },
    quiet: { borderColor: c.line },
    urgent: { backgroundColor: c.urgent },
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.5 },
    buttonText: { fontSize: 16, fontWeight: '800', textAlign: 'center' },
    primaryText: { color: c.paper },
    quietText: { color: c.ink },
    urgentText: { color: c.onUrgent },
    notice: { padding: 16, borderRadius: 8, backgroundColor: c.tintStrong },
    noticeError: { backgroundColor: c.surface, borderWidth: 2, borderColor: c.urgentText },
    panel: { padding: 20, borderRadius: 20, backgroundColor: c.tint, gap: 14 },
    empty: { paddingVertical: 20, gap: 6 },
    emptyTitle: { fontSize: 20, fontWeight: '800', color: c.ink },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 2,
      borderColor: c.line,
    },
    chipOn: { backgroundColor: c.blue, borderColor: c.blue },
    chipText: { fontSize: 15, fontWeight: '700', color: c.ink },
    chipTextOn: { color: c.paper },
    toggle: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 14 },
    form: { gap: 18 },
    field: { gap: 8 },
    label: { fontSize: 16, fontWeight: '700', color: c.ink },
    input: {
      minHeight: 50,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderWidth: 2,
      borderColor: c.inkSoft,
      borderRadius: 8,
      backgroundColor: c.surface,
      color: c.ink,
      fontSize: 17,
    },
    multiline: { minHeight: 92, textAlignVertical: 'top' },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' },
    rows: { borderTopWidth: 2, borderTopColor: c.ink },
    row: { paddingVertical: 16, gap: 10, borderBottomWidth: 1, borderBottomColor: c.line },
    rowHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
    rowName: { fontSize: 18, lineHeight: 23, fontWeight: '800', letterSpacing: -0.2, color: c.ink },
    quantity: {
      minWidth: 36,
      textAlign: 'center',
      fontSize: 22,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
      color: c.ink,
    },
    step: {
      width: 48,
      height: 48,
      borderRadius: 24,
      borderWidth: 2,
      borderColor: c.line,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepText: { fontSize: 24, lineHeight: 28, fontWeight: '700', color: c.ink },
    check: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 14 },
    box: {
      width: 28,
      height: 28,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: c.inkSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    boxOn: { backgroundColor: c.blue, borderColor: c.blue },
    boxMark: { color: c.paper, fontWeight: '800', fontSize: 17, lineHeight: 21 },
    night: { padding: 24, borderRadius: 20, backgroundColor: c.night, gap: 16 },
    nightName: {
      fontSize: 38,
      lineHeight: 41,
      fontWeight: '800',
      letterSpacing: -1.2,
      color: c.onNight,
    },
    nightText: { fontSize: 19, lineHeight: 27, fontWeight: '600', color: c.onNight },
  });

// Les styles ne dépendent que du thème : une feuille par thème, créée une fois.
const once = () => {
  let sheet: ReturnType<typeof make> | undefined;
  return (c: Palette) => (sheet ??= make(c));
};
const lightStyles = once();
const darkStyles = once();
