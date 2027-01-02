import {
  ArrowRight,
  Backpack,
  Barcode,
  Bell,
  CaretDown,
  Check,
  CheckCircle,
  Circle,
  CircleNotch,
  ClockCounterClockwise,
  Eye,
  EyeSlash,
  FileMagnifyingGlass,
  FirstAidKit,
  Folder,
  Gear,
  House,
  List,
  ListChecks,
  Minus,
  Moon,
  Package,
  Phone,
  Plus,
  Sun,
  SuitcaseRolling,
  UserCircle,
  UsersThree,
  WarningCircle,
  X,
} from '@phosphor-icons/react/dist/ssr';
import type { FeatureId } from '@diabrain/core';

/** Toutes les icônes du site viennent de Phosphor, en graisse « regular » (DESIGN.md). */
const ICONS = {
  arrow: ArrowRight,
  bag: Backpack,
  bell: Bell,
  caret: CaretDown,
  check: Check,
  close: X,
  done: CheckCircle,
  emergency: FirstAidKit,
  hide: EyeSlash,
  home: House,
  menu: List,
  minus: Minus,
  moon: Moon,
  phone: Phone,
  plus: Plus,
  settings: Gear,
  show: Eye,
  sun: Sun,
  todo: Circle,
  wait: CircleNotch,
  warning: WarningCircle,
} as const;

const FEATURE_ICONS: Record<FeatureId, typeof ArrowRight> = {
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

const SIZE = 22;

/** Décorative : le texte voisin, visible ou `visually-hidden`, porte le sens. */
export function Icon({ name, className }: { name: keyof typeof ICONS; className?: string }) {
  const Glyph = ICONS[name];
  return <Glyph size={SIZE} className={`icon ${className ?? ''}`.trim()} aria-hidden="true" />;
}

export function FeatureIcon({ id }: { id: FeatureId }) {
  const Glyph = FEATURE_ICONS[id];
  return <Glyph size={SIZE} className="icon" aria-hidden="true" />;
}
