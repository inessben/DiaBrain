import { LegalPage, legalMetadata } from '@/components/legal';

export const metadata = legalMetadata('privacy');

export default function Page() {
  return <LegalPage id="privacy" />;
}
