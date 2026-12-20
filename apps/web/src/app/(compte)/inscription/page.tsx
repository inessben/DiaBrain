import type { Metadata } from 'next';
import { RegisterPage } from '@/components/app/account';

export const metadata: Metadata = { title: 'Créer un compte', robots: { index: false } };

export default function Page() {
  return <RegisterPage />;
}
