import { ChevronDown, RefreshCw } from 'lucide-react';

/**
 * Pure visual, high-contrast animated illustration showing a hand gently placing
 * the National ID card into the slot directly below the kiosk monitor.
 * Designed for low-literacy and elderly visitors — zero reading required.
 */
export function HandCardSlotAnimation() {
  return (
    <div className="relative flex flex-col items-center justify-center">
      {/* Animated Hand + National ID sliding into the physical under-monitor slot */}
      <div className="relative flex h-64 w-80 flex-col items-center justify-between sm:h-72 sm:w-96">
        <div className="animate-card-insert relative z-10 flex flex-col items-center">
          <svg
            viewBox="0 0 280 185"
            className="h-44 w-64 drop-shadow-[0_12px_28px_rgba(245,158,11,0.22)] sm:h-48 sm:w-72"
            aria-hidden="true"
          >
            {/* National ID Card */}
            <rect
              x="44"
              y="26"
              width="192"
              height="120"
              rx="14"
              fill="#0F172A"
              stroke="#FBBF24"
              strokeWidth="4"
            />
            {/* Card top header bar */}
            <rect x="60" y="42" width="108" height="10" rx="5" fill="#FBBF24" opacity="0.85" />
            <rect x="60" y="62" width="84" height="8" rx="4" fill="#64748B" />
            <rect x="60" y="78" width="64" height="8" rx="4" fill="#475569" />
            {/* Chip */}
            <rect x="62" y="102" width="32" height="24" rx="5" fill="#F59E0B" opacity="0.9" />
            {/* Portrait frame inside National ID */}
            <rect
              x="170"
              y="62"
              width="50"
              height="66"
              rx="8"
              fill="#1E293B"
              stroke="#FBBF24"
              strokeWidth="2"
              strokeOpacity="0.65"
            />
            <circle cx="195" cy="85" r="10" fill="#FDE68A" opacity="0.85" />
            <path
              d="M178 122 C178 108 212 108 212 122"
              fill="#FDE68A"
              opacity="0.85"
            />

            {/* Stylized friendly hand gripping the top-right edge of the card */}
            <path
              d="M148 8 C164 4 184 12 192 26 L206 48 C212 58 198 68 189 60 L176 48 C170 42 162 42 156 46 L142 52 C132 56 125 44 134 36 L144 26 C138 18 140 10 148 8 Z"
              fill="#FDBA74"
              stroke="#7C2D12"
              strokeWidth="2.5"
            />
            <rect x="158" y="0" width="32" height="16" rx="6" fill="#334155" />
          </svg>
        </div>

        {/* Physical Illuminated Under-Monitor Slot */}
        <div className="relative flex w-72 flex-col items-center sm:w-84">
          <div className="flex items-center gap-2 text-amber-300" aria-hidden="true">
            <ChevronDown className="h-8 w-8 animate-bounce" />
            <ChevronDown className="h-9 w-9 animate-bounce" />
            <ChevronDown className="h-8 w-8 animate-bounce" />
          </div>
          <div className="mt-1 h-5 w-full rounded-full border-2 border-amber-400/70 bg-slate-950 p-1 shadow-[0_0_24px_rgba(245,158,11,0.45)]">
            <div className="h-full w-full rounded-full bg-gradient-to-r from-amber-500/40 via-amber-300 to-amber-500/40" />
          </div>
        </div>
      </div>

      {/* Clear 4-way card orientation reassurance */}
      <div className="mt-5 inline-flex items-center gap-2.5 rounded-xl border border-amber-400/35 bg-amber-500/10 px-5 py-2.5 text-sm font-bold text-amber-200">
        <RefreshCw className="h-5 w-5 text-amber-400" aria-hidden="true" />
        <span>از هر جهت بگذارید قابل خواندن است (چرخش خودکار)</span>
      </div>
    </div>
  );
}
