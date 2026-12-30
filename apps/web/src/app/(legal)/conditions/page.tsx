import { LegalPage, legalMetadata } from '@/components/legal';

export const metadata = legalMetadata('terms');

export default function Page() {
  return <LegalPage id="terms" />;
}
