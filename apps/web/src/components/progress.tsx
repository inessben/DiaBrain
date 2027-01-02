import type { ReactNode } from 'react';
import { Icon } from './icons';

/** Avancement vers un but : ce qui est fait, ce qui reste, et une vraie arrivée. */
export function Progress({
  done,
  total,
  label,
  children,
}: {
  done: number;
  total: number;
  /** Nom de la barre pour un lecteur d'écran. */
  label: string;
  children: ReactNode;
}) {
  const complete = done >= total;
  return (
    <div className="progress" data-complete={complete || undefined}>
      <p className="progress__text" role="status">
        {complete && <Icon name="done" />}
        <span>{children}</span>
      </p>
      <progress value={done} max={total} aria-label={label} />
    </div>
  );
}
