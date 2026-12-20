import { useColorScheme } from 'react-native';

/** Mêmes couleurs que le web (DESIGN.md) ; contrastes AA vérifiés dans les deux thèmes. */
const light = {
  paper: '#f4f7fb',
  surface: '#ffffff',
  tint: '#e3ecf7',
  tintStrong: '#d3e1f2',
  ink: '#0d1b2e',
  inkSoft: '#4a5870',
  line: '#c9d6e8',
  blue: '#1f48c7',
  accent: '#b85a0a',
  plus: '#8a4b06',
  urgent: '#b42318',
  urgentPressed: '#912018',
  urgentText: '#b42318',
  onUrgent: '#ffffff',
  night: '#0d1b2e',
  onNight: '#eaf0f8',
  onNightSoft: '#c9d3e3',
  nightAccent: '#f2a33a',
};

const dark: typeof light = {
  paper: '#0a1422',
  surface: '#111e31',
  tint: '#172840',
  tintStrong: '#1f3452',
  ink: '#eaf0f8',
  inkSoft: '#a9b6ca',
  line: '#2a3f5e',
  blue: '#8ca8ff',
  accent: '#f2a33a',
  plus: '#f5b866',
  urgent: '#c4261a',
  urgentPressed: '#d93a2d',
  urgentText: '#ff8a80',
  onUrgent: '#ffffff',
  night: '#050b14',
  onNight: '#eaf0f8',
  onNightSoft: '#c9d3e3',
  nightAccent: '#f2a33a',
};

export type Palette = typeof light;

/** Suit le thème du téléphone (app.json : userInterfaceStyle « automatic »). */
export function usePalette(): { colors: Palette; dark: boolean } {
  const isDark = useColorScheme() === 'dark';
  return { colors: isDark ? dark : light, dark: isDark };
}
