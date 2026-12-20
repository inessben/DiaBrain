import type { Metadata } from 'next';
import { ForgotPage } from '@/components/app/account';

export const metadata: Metadata = { title: 'Mot de passe oublié', robots: { index: false } };

export default function Page() {
  return <ForgotPage />;
}
