'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDiaBrain } from '@/lib/diabrain';
import { RegisterForm } from './app/account';

/** L'inscription au bout de l'accueil : le même formulaire que la page « Créer un compte ». */
export function RegisterCard() {
  const router = useRouter();
  const { status } = useDiaBrain();
  return (
    <div className="panel register-card">
      <h3 className="panel__title">{status === 'ready' ? 'Mon espace' : 'Créer un compte'}</h3>
      {status === 'ready' ? (
        <>
          <p className="muted">Vous êtes déjà connecté.</p>
          <Link href="/mon-espace" className="button button--primary">
            Ouvrir mon espace
          </Link>
        </>
      ) : (
        <RegisterForm onDone={() => router.push('/mon-espace')} />
      )}
    </div>
  );
}
