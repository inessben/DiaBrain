import type { Metadata } from 'next';
import { ResetPage } from '@/components/app/account';

export const metadata: Metadata = { title: 'Nouveau mot de passe', robots: { index: false } };

export default function Page() {
  return <ResetPage />;
}
