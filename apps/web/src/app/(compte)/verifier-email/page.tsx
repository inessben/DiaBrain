import type { Metadata } from 'next';
import { VerifyPage } from '@/components/app/account';

export const metadata: Metadata = { title: 'Confirmer votre adresse', robots: { index: false } };

export default function Page() {
  return <VerifyPage />;
}
