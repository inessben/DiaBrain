import { LegalPage, legalMetadata } from '@/components/legal';

export const metadata = legalMetadata('legal-notice');

export default function Page() {
  return <LegalPage id="legal-notice" />;
}
