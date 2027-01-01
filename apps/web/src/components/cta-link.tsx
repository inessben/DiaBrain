import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from './icons';

/** L'action principale d'une page publique. La pastille fléchée lui est réservée (DESIGN.md). */
export function CtaLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="button button--primary button--go">
      {children}
      <span className="button__disc">
        <Icon name="arrow" />
      </span>
    </Link>
  );
}
