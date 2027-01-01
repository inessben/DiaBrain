import { useColorScheme } from 'react-native';

/** Mêmes couleurs que le web (DESIGN.md) ; contrastes AA vérifiés dans les deux thèmes. */
const light = {
  paper: '#f6f9fd',
  surface: '#ffffff',
  tint: '#e6eef9',
  tintStrong: '#d3e0f2',
  ink: '#0b1a38',
  inkSoft: '#4a5874',
  line: '#d3e0f2',
  field: '#7584a0',
  /** Ne colore que ce qui se touche. */
  accent: '#1a4ff0',
  onAccent: '#ffffff',
  /** Erreurs et confirmation de suppression seulement. */
  error: '#b42318',
  onError: '#ffffff',
  /** Carte d'urgence seulement. */
  night: '#0b1a38',
  onNight: '#eef3fb',
  onNightSoft: '#b9c4d8',
  shadow: '0px 12px 32px rgba(11, 26, 56, 0.04)',
};

const dark: typeof light = {
  paper: '#0a111f',
  surface: '#131d30',
  tint: '#1d2940',
  tintStrong: '#2a3853',
  ink: '#eef3fb',
  inkSoft: '#aebad0',
  line: '#2a3853',
  field: '#7887a3',
  accent: '#9db4ff',
  onAccent: '#0a111f',
  error: '#ff9a91',
  onError: '#0a111f',
  night: '#000000',
  onNight: '#eef3fb',
  onNightSoft: '#b9c4d8',
  shadow: '0px 0px 0px rgba(0, 0, 0, 0)',
};

export type Palette = typeof light;

/** Une police, deux graisses, trois tailles (DESIGN.md). Android exige un nom par graisse. */
const REGULAR = 'OpenSans_400Regular';
const BOLD = 'OpenSans_600SemiBold';
export const type = {
  title: { fontFamily: BOLD, fontSize: 36, lineHeight: 42, letterSpacing: -0.9 },
  subtitle: { fontFamily: BOLD, fontSize: 24, lineHeight: 31, letterSpacing: -0.2 },
  strong: { fontFamily: BOLD, fontSize: 16, lineHeight: 24 },
  text: { fontFamily: REGULAR, fontSize: 16, lineHeight: 26 },
} as const;

/** Suit le thème du téléphone (app.json : userInterfaceStyle « automatic »). */
export function usePalette(): { colors: Palette; dark: boolean } {
  const isDark = useColorScheme() === 'dark';
  return { colors: isDark ? dark : light, dark: isDark };
}
