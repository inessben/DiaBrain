'use client';

import {
  useId,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { Icon } from '@/components/icons';
import { errorText } from '@/lib/diabrain';

type FieldProps = { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>;

export function Field({ label, hint, ...input }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-describedby={hint ? `${id}-aide` : undefined} {...input} />
      {hint && (
        <p id={`${id}-aide`} className="field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Mot de passe, affichable : une faute de frappe se voit avant l'envoi. */
export function Password({ fresh = false }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{fresh ? 'Nouveau mot de passe' : 'Mot de passe'}</label>
      <div className="field__with-button">
        <input
          id={id}
          name="password"
          type={visible ? 'text' : 'password'}
          required
          minLength={fresh ? 12 : undefined}
          maxLength={128}
          autoComplete={fresh ? 'new-password' : 'current-password'}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={fresh ? `${id}-aide` : undefined}
        />
        <button
          type="button"
          className="icon-button"
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
        >
          <Icon name={visible ? 'hide' : 'show'} />
          <span className="visually-hidden">Afficher le mot de passe</span>
        </button>
      </div>
      {fresh && (
        <p id={`${id}-aide`} className="field__hint">
          12 caractères au minimum. Une phrase convient très bien.
        </p>
      )}
    </div>
  );
}

/** Erreur annoncée : l'icône et le texte la signalent autant que la couleur. */
export function ErrorNotice({ children }: { children: ReactNode }) {
  return (
    <p className="notice notice--error" role="alert">
      <Icon name="warning" />
      <span>{children}</span>
    </p>
  );
}

const Busy = () => (
  <>
    <Icon name="wait" className="icon--spin" />
    Un instant
  </>
);

export function SelectField({
  label,
  name,
  options,
  defaultValue,
}: {
  label: string;
  name: string;
  options: readonly (readonly [value: string, label: string])[];
  defaultValue?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} name={name} defaultValue={defaultValue}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

export function CheckField({
  label,
  ...input
}: { label: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="check">
      <input type="checkbox" {...input} />
      <span>{label}</span>
    </label>
  );
}

const noop = () => () => undefined;
/** Faux dans le HTML statique, vrai dès que la page réagit. */
const useInteractive = () =>
  useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );

/** Formulaire : envoi en cours, erreur annoncée, valeurs conservées en cas d'échec. */
export function Form({
  submit,
  kind = 'primary',
  onSubmit,
  onCancel,
  children,
}: {
  submit: string;
  kind?: 'primary' | 'danger';
  onSubmit: (data: FormData) => Promise<unknown>;
  onCancel?: () => void;
  children: ReactNode;
}) {
  const interactive = useInteractive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit(new FormData(event.currentTarget));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    // Validé avant que la page réagisse, un formulaire part par le navigateur : le bouton attend,
    // et `post` garantit qu'un mot de passe ne finit jamais dans l'adresse.
    <form className="form" method="post" onSubmit={handle}>
      {children}
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <div className="form__actions">
        <button
          type="submit"
          className={`button button--${kind}`}
          disabled={busy || !interactive}
          aria-busy={busy}
        >
          {busy ? <Busy /> : submit}
        </button>
        {onCancel && (
          <button type="button" className="button button--quiet" onClick={onCancel}>
            Annuler
          </button>
        )}
      </div>
    </form>
  );
}

/** Suppression en deux temps : la confirmation remplace le bouton, sans fenêtre. */
export function DeleteButton({ what, onConfirm }: { what: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="button button--quiet" onClick={() => setAsking(true)}>
        Supprimer
        <span className="visually-hidden"> {what}</span>
      </button>
    );
  }
  return (
    <span className="confirm" role="group" aria-label={`Supprimer ${what} ?`}>
      <button type="button" className="button button--danger" autoFocus onClick={onConfirm}>
        Confirmer la suppression
      </button>
      <button type="button" className="button button--quiet" onClick={() => setAsking(false)}>
        Garder
      </button>
    </span>
  );
}

/** Action qui exige le réseau : état et erreur affichés à côté du bouton. */
export function ActionButton({
  children,
  onAction,
  kind = 'quiet',
}: {
  children: ReactNode;
  onAction: () => Promise<unknown>;
  kind?: 'quiet' | 'primary';
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <button
        type="button"
        className={`button button--${kind}`}
        disabled={busy}
        aria-busy={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await onAction();
          } catch (err) {
            setError(errorText(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Busy /> : children}
      </button>
      {error && <ErrorNotice>{error}</ErrorNotice>}
    </>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty__title">{title}</p>
      <p>{children}</p>
    </div>
  );
}

export const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim();
export const optional = (data: FormData, name: string) => text(data, name) || undefined;
export const integer = (data: FormData, name: string) => Number(text(data, name) || 0);
export const options = <T extends string>(labels: Record<T, string>) =>
  Object.entries(labels) as [T, string][];
