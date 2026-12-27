import React from 'react';
import { Flame, Home, Search, Tv, User, Zap } from 'lucide-react';
import { APP_CONFIG, ReactionId } from '../../config/piukeConfig';
import { TvConnectionStatus } from '../../services/tvSync';
import { CustomMediaSlot } from '../../utils/customMediaStore';
import { triggerTactileFeedback } from '../../utils/nativeAndroid';
import { getReactionById, PiukeReactionCard } from '../PiukeMascot';

export type MainMobileTab = 'home' | 'search' | 'tv' | 'profile';

interface Button3DProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'neonBlue' | 'neonYellow' | 'gold' | 'white' | 'darkBadge' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

const BUTTON_VARIANTS: Record<NonNullable<Button3DProps['variant']>, string> = {
  neonBlue:
    'bg-[#00D4FF] border-[#0099CC] text-[#0F172A] hover:bg-[#22DCFF]',
  neonYellow:
    'bg-[#FFE600] border-[#D97706] text-[#0F172A] hover:bg-[#FFEC33]',
  gold:
    'bg-[#F59E0B] border-[#B45309] text-white hover:bg-[#FBBF24] hover:text-[#0F172A]',
  white:
    'bg-white border-[#CBD5E1] text-[#0F172A] hover:bg-[#F8FAFC]',
  darkBadge:
    'bg-[#0F172A] border-[#020617] text-[#FFE600] hover:bg-[#1E293B]',
  danger:
    'bg-[#FF4B4B] border-[#CC2929] text-white hover:bg-[#FF6161]',
};

const BUTTON_SIZES: Record<NonNullable<Button3DProps['size']>, string> = {
  sm: 'min-h-[40px] px-3.5 py-2 text-xs',
  md: 'min-h-[48px] px-5 py-3 text-sm',
  lg: 'min-h-[54px] px-6 py-3.5 text-base',
};

export function Button3D({
  variant = 'neonBlue',
  size = 'md',
  className = '',
  children,
  onClick,
  ...rest
}: Button3DProps) {
  return (
    <button
      {...rest}
      onClick={(e) => {
        triggerTactileFeedback('light');
        onClick?.(e);
      }}
      className={`rounded-2xl border-2 border-b-4 font-display font-extrabold uppercase tracking-wide active:border-b-2 active:translate-y-[2px] transition-all flex items-center justify-center gap-2 whitespace-nowrap select-none disabled:opacity-55 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D4FF] ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
    >
      {children}
    </button>
  );
}

interface GamifiedCardProps {
  children: React.ReactNode;
  accent?: 'default' | 'gold' | 'neonBlue' | 'neonYellow';
  className?: string;
}

const CARD_ACCENTS: Record<NonNullable<GamifiedCardProps['accent']>, string> = {
  default: 'border-[#E2E8F0]',
  gold: 'border-[#F59E0B]',
  neonBlue: 'border-[#00D4FF]',
  neonYellow: 'border-[#F59E0B]',
};

export function GamifiedCard({
  children,
  accent = 'default',
  className = '',
}: GamifiedCardProps) {
  return (
    <div
      className={`bg-white rounded-3xl border-2 border-b-4 ${CARD_ACCENTS[accent]} ${className}`}
    >
      {children}
    </div>
  );
}

interface MascotBubbleProps {
  message: string;
  reactionId?: ReactionId;
  customMedia: Partial<Record<CustomMediaSlot, string>>;
  badge?: string;
  action?: React.ReactNode;
}

export function MascotBubble({
  message,
  reactionId = 'rindo',
  customMedia,
  badge,
  action,
}: MascotBubbleProps) {
  const reaction = getReactionById(reactionId);

  return (
    <div className="flex items-start gap-3">
      <div className="shrink-0 pt-0.5">
        <PiukeReactionCard reaction={reaction} customMedia={customMedia} size="sm" />
      </div>

      <div className="relative flex-1 bg-white rounded-3xl border-2 border-[#E2E8F0] border-b-4 px-4 py-3 shadow-sm">
        <span
          aria-hidden="true"
          className="absolute -left-[9px] top-6 w-4 h-4 bg-white border-l-2 border-b-2 border-[#E2E8F0] rotate-45"
        />
        <div className="space-y-1.5 relative">
          {badge && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#0F172A] text-[#FFE600] font-display text-[11px] font-extrabold tracking-wide">
              {badge}
            </span>
          )}
          <p className="text-sm font-semibold text-[#0F172A] leading-snug">{message}</p>
          {action && <div className="pt-1">{action}</div>}
        </div>
      </div>
    </div>
  );
}

interface TopStatusBarProps {
  streakDays: number;
  xp: number;
  tvStatus: TvConnectionStatus;
  customMedia?: Partial<Record<CustomMediaSlot, string>>;
  onOpenTvModal: () => void;
  onLogoClick?: () => void;
}

export function TopStatusBar({
  streakDays,
  xp,
  tvStatus,
  customMedia,
  onOpenTvModal,
  onLogoClick,
}: TopStatusBarProps) {
  const tvConnected = tvStatus === 'connected';
  const logoSrc = customMedia?.logo || APP_CONFIG.LOGO_PATH;

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b-2 border-[#E2E8F0] pt-safe px-safe">
      <div className="max-w-md md:max-w-4xl lg:max-w-6xl mx-auto h-14 [@media(orientation:landscape)_and_(max-height:500px)]:h-12 px-4 flex items-center justify-between gap-2">
        {/* Marca oficial com a nova logo PiuKê */}
        <button
          type="button"
          onClick={onLogoClick}
          className="px-2 py-1 rounded-xl bg-white border-2 border-[#E2E8F0] border-b-3 hover:border-[#00D4FF] flex items-center gap-2 shrink-0 active:translate-y-0.5 transition-all"
        >
          <img
            src={logoSrc}
            alt="PiuKê"
            className="w-7 h-7 object-contain shrink-0 select-none"
          />
          <span className="font-display text-base font-black tracking-tight hidden xs:inline sm:inline">
            <span className="text-[#0099CC]">Piu</span>
            <span className="text-[#D97706]">Kê</span>
          </span>
        </button>

        {/* Ofensiva (Dourado) + XP (Amarelo Neon em badge escuro) + TV (Azul Neon) */}
        <div className="flex items-center gap-2">
          <div
            title="Ofensiva de dias cantando"
            className="h-9 px-2.5 rounded-xl bg-[#FFFBEB] border-2 border-[#FDE68A] flex items-center gap-1"
          >
            <Flame className="w-4 h-4 text-[#D97706] fill-[#F59E0B]" />
            <span className="font-mono text-xs font-extrabold text-[#B45309] tabular-nums">
              {streakDays}
            </span>
          </div>

          <div
            title="XP total acumulado"
            className="h-9 px-2.5 rounded-xl bg-[#0F172A] border-b-2 border-black flex items-center gap-1"
          >
            <Zap className="w-3.5 h-3.5 text-[#FFE600] fill-[#FFE600]" />
            <span className="font-mono text-xs font-extrabold text-[#FFE600] tabular-nums">
              {xp} XP
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerTactileFeedback('light');
              onOpenTvModal();
            }}
            aria-label={tvConnected ? 'Android TV conectada' : 'Conectar Android TV'}
            className={`min-h-[38px] px-2.5 rounded-xl border-2 border-b-3 text-xs font-extrabold flex items-center gap-1 transition-all whitespace-nowrap shrink-0 active:translate-y-0.5 ${
              tvConnected
                ? 'bg-[#00D4FF] border-[#0099CC] text-[#0F172A]'
                : 'bg-white border-[#CBD5E1] text-[#475569] hover:border-[#00D4FF] hover:text-[#0F172A]'
            }`}
          >
            <Tv className="w-3.5 h-3.5" />
            <span>{tvConnected ? 'TV ON' : 'TV'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

interface BottomNavProps {
  activeTab: MainMobileTab;
  queueCount: number;
  tvConnected: boolean;
  onSelectTab: (tab: MainMobileTab) => void;
}

export function BottomNav({
  activeTab,
  queueCount,
  tvConnected,
  onSelectTab,
}: BottomNavProps) {
  const items: Array<{
    id: MainMobileTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }> = [
    {
      id: 'home',
      label: 'Início',
      icon: Home,
      badge: queueCount > 0 ? String(queueCount) : undefined,
    },
    { id: 'search', label: 'Buscar', icon: Search },
    {
      id: 'tv',
      label: 'Modo TV',
      icon: Tv,
      badge: tvConnected ? 'ON' : undefined,
    },
    { id: 'profile', label: 'Perfil', icon: User },
  ];

  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 inset-x-0 z-40 pointer-events-none px-safe"
    >
      <div className="max-w-md md:max-w-xl mx-auto pointer-events-auto bg-white/95 backdrop-blur-md border-t-2 md:border-2 border-[#E2E8F0] md:mb-3 md:rounded-3xl md:shadow-lg pb-safe md:pb-1">
        <div className="grid grid-cols-4 h-16 [@media(orientation:landscape)_and_(max-height:500px)]:h-12 items-center px-2">
          {items.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  triggerTactileFeedback('light');
                  onSelectTab(item.id);
                }}
                className={`relative h-12 [@media(orientation:landscape)_and_(max-height:500px)]:h-10 mx-1 rounded-2xl flex flex-col [@media(orientation:landscape)_and_(max-height:500px)]:flex-row md:flex-row items-center justify-center gap-0.5 [@media(orientation:landscape)_and_(max-height:500px)]:gap-2 md:gap-2 transition-all ${
                  active
                    ? 'bg-[#E0F9FF] border-2 border-[#00D4FF] text-[#007799]'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.badge && (
                    <span className="absolute -top-1.5 -right-3 px-1 rounded-full bg-[#0F172A] text-[#FFE600] font-mono text-[9px] font-extrabold leading-tight">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="font-display text-[10px] md:text-xs font-extrabold uppercase tracking-wide">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
