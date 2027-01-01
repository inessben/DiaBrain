/** Cadrages de la photo d'accueil, produits par `scripts/build-hero.mjs`. */
const WIDTHS = {
  parent: [700, 1400],
  jeu: [700, 1400],
  salon: [1000, 1800],
  tapis: [1000, 1800],
  famille: [1000, 1800],
  crayons: [1000, 1800],
} as const;

export type PhotoName = keyof typeof WIDTHS;

/** `alt` vide : la photo accompagne un texte qui dit déjà tout. */
export function Photo({
  name,
  sizes,
  alt = '',
  className,
  eager = false,
}: {
  name: PhotoName;
  sizes: string;
  alt?: string;
  className?: string;
  /** Déjà sous les yeux quand elle arrive dans la page. */
  eager?: boolean;
}) {
  const set = (format: string) =>
    WIDTHS[name].map((w) => `/photo-${name}-${w}.${format} ${w}w`).join(', ');
  return (
    <picture>
      <source type="image/avif" srcSet={set('avif')} sizes={sizes} />
      <source type="image/webp" srcSet={set('webp')} sizes={sizes} />
      <img
        className={className}
        src={`/photo-${name}-${WIDTHS[name][0]}.webp`}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
      />
    </picture>
  );
}
