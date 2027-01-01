import type { FeatureGroup, FeatureId } from '@diabrain/core';
import { BagDemo } from './bag-demo';
import { FeatureIcon } from './icons';
import { Photo, type PhotoName } from './photo';

interface Scene {
  title: string;
  rows: { icon: FeatureId; name: string; detail: string }[];
  note: string;
  photo?: PhotoName;
}

/** Extraits d'écran avec des données d'exemple, annoncées comme telles sous chaque extrait. */
const SCENES: Partial<Record<FeatureGroup, Scene>> = {
  daily: {
    title: "Aujourd'hui.",
    rows: [
      { icon: 'reminders', name: 'Changer le capteur', detail: 'Ce soir, 19 h' },
      { icon: 'stocks', name: 'Bandelettes', detail: 'Stock bas, il en reste 10' },
      { icon: 'smart-bags', name: 'Sac de sport', detail: 'À vérifier avant demain' },
    ],
    note: 'Exemple de « Mon espace »',
    photo: 'parent',
  },
  documents: {
    title: 'Ordonnance lue.',
    rows: [
      { icon: 'stocks', name: 'Capteurs', detail: 'Ajoutés au stock' },
      { icon: 'stocks', name: 'Bandelettes', detail: 'À valider par vous' },
      { icon: 'reminders', name: 'Renouvellement', detail: 'Rappel programmé' },
    ],
    note: "Exemple d'analyse",
  },
  family: {
    title: 'Vos proches.',
    rows: [
      {
        icon: 'parent-mode',
        name: 'Alex, parent',
        detail: 'Voit les stocks, les sacs, les rappels',
      },
      { icon: 'parent-mode', name: 'Dominique, grand-parent', detail: 'Voit les sacs seulement' },
    ],
    note: 'Exemple de partage',
    photo: 'jeu',
  },
};

export function ModuleScene({ group }: { group: FeatureGroup }) {
  if (group === 'outings') {
    return (
      <div className="scene scene--blue">
        <BagDemo />
      </div>
    );
  }
  const scene = SCENES[group];
  if (!scene) return null;
  return (
    <figure className={scene.photo ? 'scene scene--photo' : 'scene'}>
      {scene.photo && (
        <Photo name={scene.photo} sizes="(max-width: 860px) 100vw, 50vw" className="scene__photo" />
      )}
      <div className="panel scene__panel">
        <p className="panel__title">{scene.title}</p>
        <ul className="scene__rows">
          {scene.rows.map((row) => (
            <li key={row.name}>
              <FeatureIcon id={row.icon} />
              <span className="scene__name">{row.name}</span>
              <span className="scene__detail">{row.detail}</span>
            </li>
          ))}
        </ul>
      </div>
      <figcaption>{scene.note}</figcaption>
    </figure>
  );
}
