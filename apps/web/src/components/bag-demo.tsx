'use client';

import { useState } from 'react';
import { CheckField } from './app/ui';
import { Progress } from './progress';

const ITEMS = ['Lecteur et bandelettes', 'Kit de resucrage', 'Capteur de rechange', 'Ordonnance'];

/** Le contrôle d'un sac, à essayer sans compte : même liste et même arrivée que dans l'application. */
export function BagDemo() {
  const [packed, setPacked] = useState<ReadonlySet<string>>(new Set(ITEMS.slice(0, 2)));
  const left = ITEMS.length - packed.size;
  return (
    <section className="panel scene__panel" aria-labelledby="titre-essai">
      <h4 id="titre-essai" className="panel__title">
        Sac de sport
      </h4>
      <Progress done={packed.size} total={ITEMS.length} label="Contenu du sac d'exemple">
        {left === 0
          ? 'Tout est dans le sac. Vous pouvez partir.'
          : `${packed.size} sur ${ITEMS.length}, il manque ${left > 1 ? `${left} articles` : 'un article'}`}
      </Progress>
      <ul className="checklist">
        {ITEMS.map((item) => (
          <li key={item}>
            <CheckField
              label={item}
              checked={packed.has(item)}
              onChange={(e) => {
                const next = new Set(packed);
                if (e.currentTarget.checked) next.add(item);
                else next.delete(item);
                setPacked(next);
              }}
            />
          </li>
        ))}
      </ul>
      <p className="muted">Exemple à cocher. Rien n&apos;est enregistré.</p>
    </section>
  );
}
