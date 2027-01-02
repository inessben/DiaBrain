'use client';

import {
  CONSENTS,
  MIN_AGE_HINT,
  MIN_AGE_LABEL,
  getLegalDocument,
  type LegalId,
} from '@diabrain/core';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { client, errorText, useDiaBrain } from '@/lib/diabrain';
import { deviceName } from '@/lib/push';
import { CheckField, ErrorNotice, Field, Form, Password, optional, text } from './ui';

function AccountPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="container screen form--narrow">
      <h1 className="title">{title}.</h1>
      {children}
    </div>
  );
}

/** Déjà connecté, ou connexion réussie : direction Mon espace. */
function useEnter() {
  const router = useRouter();
  const { status } = useDiaBrain();
  useEffect(() => {
    if (status === 'ready') router.replace('/mon-espace');
  }, [status, router]);
}

const Email = () => (
  <Field
    label="Adresse e-mail"
    name="email"
    type="email"
    required
    autoComplete="email"
    maxLength={254}
  />
);

export function LoginPage() {
  useEnter();
  const { status, pending } = useDiaBrain();
  return (
    <AccountPage title="Se connecter">
      {status === 'expired' && (
        <p className="notice">
          Votre session a expiré.
          {pending.length > 0 &&
            ` Des modifications attendent sur cet appareil (${pending.length}) : reconnectez-vous avec le même compte pour les envoyer. Avec un autre compte, elles sont effacées.`}
        </p>
      )}
      <Form
        submit="Se connecter"
        onSubmit={(d) =>
          client.login({
            email: text(d, 'email'),
            password: String(d.get('password')),
            deviceName: deviceName(),
          })
        }
      >
        <Email />
        <Password />
      </Form>
      <p>
        <Link href="/mot-de-passe-oublie" className="text-link">
          Mot de passe oublié
        </Link>
      </p>
      <p>
        Pas encore de compte ?{' '}
        <Link href="/inscription" className="text-link">
          Créer un compte
        </Link>
      </p>
    </AccountPage>
  );
}

/** Nouvel onglet : la saisie en cours n'est pas perdue. */
const LegalLink = ({ id, children }: { id: LegalId; children: string }) => (
  <a href={getLegalDocument(id).path} target="_blank" rel="noopener" className="text-link">
    {children}
    <span className="visually-hidden"> (nouvel onglet)</span>
  </a>
);

/** `onDone` : suite à donner quand la page ne redirige pas d'elle-même. */
export function RegisterForm({ onDone }: { onDone?: () => void }) {
  const { label, description } = CONSENTS['health-data'];
  return (
    <Form
      submit="Créer mon compte"
      onSubmit={async (d) => {
        await client.register({
          email: text(d, 'email'),
          password: String(d.get('password')),
          firstName: optional(d, 'firstName'),
          acceptTerms: true,
          oldEnough: true,
          productNews: d.get('news') === 'on',
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          locale: 'fr',
          deviceName: deviceName(),
        });
        onDone?.();
      }}
    >
      <Field
        label="Prénom (facultatif)"
        name="firstName"
        autoComplete="given-name"
        maxLength={100}
      />
      <Email />
      <Password fresh />
      <CheckField
        name="age"
        required
        label={
          <>
            <strong>{MIN_AGE_LABEL}</strong> {MIN_AGE_HINT}
          </>
        }
      />
      <CheckField
        name="terms"
        required
        label={
          <>
            <strong>{label}, accord obligatoire.</strong> {description}
          </>
        }
      />
      <CheckField name="news" label="Recevoir les nouveautés de DiaBrain par e-mail (facultatif)" />
      <p>
        En créant un compte, vous acceptez les{' '}
        <LegalLink id="terms">conditions d&apos;utilisation</LegalLink>. La{' '}
        <LegalLink id="privacy">politique de confidentialité</LegalLink> explique l&apos;usage de
        vos données.
      </p>
    </Form>
  );
}

export function RegisterPage() {
  useEnter();
  return (
    <AccountPage title="Créer un compte">
      <RegisterForm />
      <p>
        Déjà un compte ?{' '}
        <Link href="/connexion" className="text-link">
          Se connecter
        </Link>
      </p>
    </AccountPage>
  );
}

export function ForgotPage() {
  const [sent, setSent] = useState(false);
  return (
    <AccountPage title="Mot de passe oublié">
      {sent ? (
        <p className="notice" role="status">
          Si un compte existe avec cette adresse, un lien vient de partir. Il n&apos;est valable que
          peu de temps : ouvrez-le dès maintenant.
        </p>
      ) : (
        <Form
          submit="Recevoir le lien"
          onSubmit={async (d) => {
            await client.api.request('POST', '/v1/auth/password/forgot', {
              body: { email: text(d, 'email') },
              auth: false,
            });
            setSent(true);
          }}
        >
          <Email />
        </Form>
      )}
    </AccountPage>
  );
}

/** Jeton reçu par e-mail ; retiré de l'adresse pour ne pas rester dans l'historique. */
function useLinkToken(): string | null {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('token') ?? '';
    setToken((current) => current || value);
    if (value) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  return token;
}

function InvalidLink({ href, label }: { href: string; label: string }) {
  return (
    <>
      <p className="notice">Ce lien est incomplet ou n&apos;est plus valable.</p>
      <Link href={href} className="button button--primary">
        {label}
      </Link>
    </>
  );
}

export function ResetPage() {
  const token = useLinkToken();
  const [done, setDone] = useState(false);
  return (
    <AccountPage title="Nouveau mot de passe">
      {done ? (
        <>
          <p className="notice" role="status">
            Mot de passe changé. Tous vos appareils ont été déconnectés.
          </p>
          <Link href="/connexion" className="button button--primary">
            Se connecter
          </Link>
        </>
      ) : token === '' ? (
        <InvalidLink href="/mot-de-passe-oublie" label="Demander un nouveau lien" />
      ) : (
        <Form
          submit="Changer le mot de passe"
          onSubmit={async (d) => {
            await client.api.request('POST', '/v1/auth/password/reset', {
              body: { token, password: String(d.get('password')) },
              auth: false,
            });
            setDone(true);
          }}
        >
          <Password fresh />
        </Form>
      )}
    </AccountPage>
  );
}

export function VerifyPage() {
  const token = useLinkToken();
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!token) return;
    client.api
      .request('POST', '/v1/auth/verify-email', { body: { token }, auth: false })
      .then(() => {
        setDone(true);
        if (client.getState().status === 'ready') void client.sync();
      })
      .catch((err: unknown) => setError(errorText(err)));
  }, [token]);
  return (
    <AccountPage title="Confirmer votre adresse">
      {token === '' ? (
        <InvalidLink href="/reglages" label="Ouvrir les réglages" />
      ) : error ? (
        <ErrorNotice>{error}</ErrorNotice>
      ) : done ? (
        <>
          <p className="notice" role="status">
            Adresse confirmée.
          </p>
          <Link href="/mon-espace" className="button button--primary">
            Ouvrir mon espace
          </Link>
        </>
      ) : (
        <p role="status">Vérification du lien</p>
      )}
    </AccountPage>
  );
}
