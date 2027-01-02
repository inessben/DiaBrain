'use client';

import Link from 'next/link';
import { useState } from 'react';
import { getFeature } from '@diabrain/core';
import { Icon } from '@/components/icons';
import { Photo, type PhotoName } from '@/components/photo';
import type { Journey } from '@/content/journeys';

const PHOTOS: Record<string, PhotoName> = {
  ordonnance: 'famille',
  sortie: 'crayons',
  voyage: 'salon',
  enfant: 'tapis',
};

/** Parcours en panneaux côte à côte : un seul ouvert à la fois, les autres réduits à leur titre. */
export function JourneyPanels({ journeys }: { journeys: Journey[] }) {
  const [openId, setOpenId] = useState(journeys[0]?.id);

  return (
    <ol className="journeys">
      {journeys.map((journey) => {
        const open = journey.id === openId;
        const panelId = `parcours-${journey.id}`;
        return (
          <li key={journey.id} className="journey" data-open={open || undefined}>
            {open && (
              <Photo
                name={PHOTOS[journey.id] ?? 'famille'}
                sizes="(max-width: 1100px) 100vw, 60vw"
                className="journey__photo"
                eager={journey.id !== journeys[0]?.id}
              />
            )}
            <h3 className="journey__heading">
              <button
                type="button"
                className="journey__toggle"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setOpenId(open ? undefined : journey.id)}
              >
                <span className="journey__title">{journey.title}</span>
                <span className="journey__sign">
                  <Icon name={open ? 'minus' : 'plus'} />
                </span>
              </button>
            </h3>
            <div id={panelId} className="journey__body" hidden={!open}>
              <ol className="journey__steps">
                {journey.steps.map((step) => {
                  const feature = getFeature(step.feature);
                  return (
                    <li key={`${journey.id}-${step.text}`}>
                      <Link href={feature.path} className="journey__module">
                        {feature.name}
                      </Link>
                      <span>{step.text}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
