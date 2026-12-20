import { Bot, Cat, Crown, Flame, Ghost, Leaf, Moon, PawPrint, Sparkles, Star, Waves, Zap, type LucideIcon } from 'lucide-react';
import type { AvatarKey } from '@contracts/profile';

export const AVATAR_ICONS: Record<AvatarKey, LucideIcon> = {
  nova: Sparkles, star: Star, moon: Moon, bolt: Zap, flame: Flame, leaf: Leaf, wave: Waves, ghost: Ghost, robot: Bot, cat: Cat, fox: PawPrint, crown: Crown,
};
export const AVATAR_KEYS = Object.keys(AVATAR_ICONS) as AvatarKey[];
export const PROFILE_COLORS = ['#7c3aed', '#a78bfa', '#db2777', '#e11d48', '#ea580c', '#ca8a04', '#16a34a', '#0d9488', '#0284c7', '#4f46e5', '#64748b', '#9333ea'];

/** Avatar de perfil: icono sobre el color elegido. `size` en rem. */
export function Avatar({ avatar, color, size = 6, className = '' }: { avatar: string; color: string; size?: number; className?: string }) {
  const Icon = AVATAR_ICONS[avatar as AvatarKey] ?? Sparkles;
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-[22%] shadow-card ${className}`}
      style={{ width: `${size}rem`, height: `${size}rem`, background: `linear-gradient(145deg, ${color}, ${color}aa)` }}
    >
      <Icon className="text-white/95" style={{ width: `${size * 0.5}rem`, height: `${size * 0.5}rem` }} strokeWidth={1.8} />
    </span>
  );
}
