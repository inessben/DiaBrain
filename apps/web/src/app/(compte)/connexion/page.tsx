import type { Metadata } from 'next';
import { LoginPage } from '@/components/app/account';

export const metadata: Metadata = { title: 'Se connecter', robots: { index: false } };

export default function Page() {
  return <LoginPage />;
}
