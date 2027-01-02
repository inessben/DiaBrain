import type { FeatureId } from '@diabrain/core';
// Import par fichier : le point d'entrée embarquerait les milliers d'icônes de la bibliothèque.
import { Backpack } from 'phosphor-react-native/src/icons/Backpack';
import { Barcode } from 'phosphor-react-native/src/icons/Barcode';
import { Bell } from 'phosphor-react-native/src/icons/Bell';
import { Camera } from 'phosphor-react-native/src/icons/Camera';
import { CaretDown } from 'phosphor-react-native/src/icons/CaretDown';
import { CaretRight } from 'phosphor-react-native/src/icons/CaretRight';
import { CaretUp } from 'phosphor-react-native/src/icons/CaretUp';
import { Check } from 'phosphor-react-native/src/icons/Check';
import { CheckCircle } from 'phosphor-react-native/src/icons/CheckCircle';
import { CircleIcon as Circle } from 'phosphor-react-native/src/icons/Circle';
import { ClockCounterClockwise } from 'phosphor-react-native/src/icons/ClockCounterClockwise';
import { Eye } from 'phosphor-react-native/src/icons/Eye';
import { EyeSlash } from 'phosphor-react-native/src/icons/EyeSlash';
import { FileMagnifyingGlass } from 'phosphor-react-native/src/icons/FileMagnifyingGlass';
import { FirstAidKit } from 'phosphor-react-native/src/icons/FirstAidKit';
import { Folder } from 'phosphor-react-native/src/icons/Folder';
import { Gear } from 'phosphor-react-native/src/icons/Gear';
import { House } from 'phosphor-react-native/src/icons/House';
import { ListChecks } from 'phosphor-react-native/src/icons/ListChecks';
import { Minus } from 'phosphor-react-native/src/icons/Minus';
import { Package } from 'phosphor-react-native/src/icons/Package';
import { Phone } from 'phosphor-react-native/src/icons/Phone';
import { Plus } from 'phosphor-react-native/src/icons/Plus';
import { SuitcaseRolling } from 'phosphor-react-native/src/icons/SuitcaseRolling';
import { UserCircle } from 'phosphor-react-native/src/icons/UserCircle';
import { UsersThree } from 'phosphor-react-native/src/icons/UsersThree';
import { WarningCircle } from 'phosphor-react-native/src/icons/WarningCircle';
import { View } from 'react-native';

/** Mêmes icônes que le site : Phosphor, graisse « regular » (DESIGN.md). */
const ICONS = {
  bell: Bell,
  camera: Camera,
  check: Check,
  close: CaretUp,
  done: CheckCircle,
  emergency: FirstAidKit,
  hide: EyeSlash,
  minus: Minus,
  next: CaretRight,
  open: CaretDown,
  phone: Phone,
  plus: Plus,
  settings: Gear,
  show: Eye,
  todo: Circle,
  warning: WarningCircle,
} as const;
export type IconName = keyof typeof ICONS;

const FEATURE_ICONS: Record<FeatureId, typeof Bell> = {
  'my-brain': House,
  'brain-scan': FileMagnifyingGlass,
  'dia-vault': Folder,
  'smart-bags': Backpack,
  'ready-check': ListChecks,
  stocks: Package,
  reminders: Bell,
  'dia-travel': SuitcaseRolling,
  timeline: ClockCounterClockwise,
  'dia-circle': UsersThree,
  'parent-mode': UserCircle,
  'emergency-card': FirstAidKit,
  'equipment-catalog': Barcode,
};

/** Décorative : le libellé voisin, ou celui du bouton, porte le sens. */
function Glyph({ of: Drawn, color }: { of: typeof Bell; color: string }) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Drawn size={22} color={color} />
    </View>
  );
}

export const Icon = ({ name, color }: { name: IconName; color: string }) => (
  <Glyph of={ICONS[name]} color={color} />
);

export const FeatureIcon = ({ id, color }: { id: FeatureId; color: string }) => (
  <Glyph of={FEATURE_ICONS[id]} color={color} />
);
