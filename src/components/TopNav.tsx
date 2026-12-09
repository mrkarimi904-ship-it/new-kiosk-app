import { RotateCcw, Wifi, WifiOff } from 'lucide-react';
import { EMBLEM_URL } from '../core/assets';
import type { ActiveView, SignalConnectionState } from '../core/types';

interface TopNavProps {
  activeView: ActiveView;
  signalState: SignalConnectionState;
  onSelectView: (view: ActiveView) => void;
  onResetCycle: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveView; label: string }> = [
  { id: 'kiosk_express', label: 'کیوسک سریع' },
  { id: 'kiosk_branch', label: 'کیوسک انتخاب مرکز' },
  { id: 'setup', label: 'راه‌اندازی اولیه' },
  { id: 'diagnostics', label: 'عیب‌یابی سیستم' },
  { id: 'settings', label: 'تنظیمات پیشرفته' },
];

export function TopNav({
  activeView,
  signalState,
  onSelectView,
  onResetCycle,
}: TopNavProps) {
  const serverTitle =
    signalState === 'connected'
      ? 'اتصال سرور برقرار است'
      : signalState === 'reconnecting'
        ? 'در حال اتصال مجدد به سرور'
        : 'قطع ارتباط با سرور';

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0B1120]/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6 lg:px-8">
        {/* Zone 1: Single-line brand mark */}
        <button
          type="button"
          onClick={() => onSelectView('kiosk_express')}
          className="flex shrink-0 items-center gap-3 whitespace-nowrap text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-lg"
        >
          <img
            src={EMBLEM_URL}
            alt="نشان دادبان"
            referrerPolicy="no-referrer"
            className="h-9 w-9 rounded-lg border border-amber-500/30 object-cover"
          />
          <span className="text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0">
            دادبان
          </span>
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          aria-label="ناوبری اصلی سامانه"
          className="flex items-center gap-1 overflow-x-auto sm:gap-6"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative px-2.5 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-md ${
                  isActive
                    ? 'text-amber-400'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-amber-400"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Server connection icon + single primary action */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div
            role="status"
            title={serverTitle}
            aria-label={serverTitle}
            data-server-status={signalState}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
              signalState === 'connected'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400'
                : signalState === 'reconnecting'
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-400'
                  : 'border-red-500/40 bg-red-500/12 text-red-400'
            }`}
          >
            {signalState === 'disconnected' ? (
              <WifiOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Wifi
                className={`h-4 w-4 ${signalState === 'reconnecting' ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
            )}
          </div>

          <button
            type="button"
            onClick={onResetCycle}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-semibold text-slate-100 whitespace-nowrap shrink-0 transition-colors hover:border-amber-500/50 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 sm:px-4 sm:text-sm"
          >
            <RotateCcw className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span className="hidden sm:inline">شروع مجدد چرخه</span>
            <span className="sm:hidden">شروع مجدد</span>
          </button>
        </div>
      </div>
    </header>
  );
}
