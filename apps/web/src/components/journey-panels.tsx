'use client';

import Link from 'next/link';
import { useState } from 'react';
import { getFeature } from '@diabrain/core';
import type { Journey } from '@/content/journeys';

/** Parcours en panneaux côte à côte : un seul ouvert à la fois, les autres réduits à leur titre. */
export function JourneyPanels({ journeys }: { journeys: Journey[] }) {
  const [openId, setOpenId] = useState(journeys[0]?.id);

  return (
    <ol className="journeys">
      {journeys.map((journey, index) => {
        const open = journey.id === openId;
        const panelId = `parcours-${journey.id}`;
        return (
          <li key={journey.id} className="journey" data-open={open || undefined}>
            <h3 className="journey__heading">
              <button
                type="button"
                className="journey__toggle"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setOpenId(journey.id)}
              >
                <span className="journey__number">Parcours {index + 1}</span>
                <span className="journey__title">{journey.title}</span>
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
