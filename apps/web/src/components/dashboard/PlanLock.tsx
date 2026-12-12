import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/ui/Icon';
import { cn } from '@/lib/cn';

/** Small "premium" pill shown next to a feature the current package doesn't include. */
export function PlanBadge({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full bg-gold-100 px-2 py-0.5 text-[11px] font-bold text-gold-800', className)}>
      <Icon name="lock" className="h-3 w-3" />
      {t('plan.premiumOnly')}
    </span>
  );
}

/** Link to the package picker, worded as an upgrade. */
export function UpgradeLink({ className, children }: { className?: string; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Link
      to="/dashboard/payment"
      className={cn('inline-flex items-center gap-1.5 text-sm font-bold text-maroon-700 hover:underline', className)}
    >
      <Icon name="sparkles" className="h-4 w-4" />
      {children ?? t('plan.upgrade')}
    </Link>
  );
}

/** Full-width card for a whole page/section the package doesn't include. */
export function PlanLockedCard({ title, description }: { title: string; description: string }) {
  const { t } = useTranslation();
  return (
    <div className="relative isolate flex flex-col items-center gap-3 overflow-hidden rounded-3xl bg-gradient-to-br from-night-800 via-maroon-700 to-maroon-600 px-6 py-12 text-center text-white shadow-book">
      <div className="absolute -top-16 h-48 w-48 rounded-full bg-gold-400/30 blur-3xl ltr:-right-10 rtl:-left-10" aria-hidden />
      <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15 text-gold-200 ring-1 ring-white/20">
        <Icon name="lock" className="h-7 w-7" />
      </span>
      <h2 className="relative font-heading-auto text-2xl font-bold text-gold-100">{title}</h2>
      <p className="relative max-w-sm text-sm leading-relaxed text-white/75">{description}</p>
      <Link
        to="/dashboard/payment"
        className="relative mt-2 inline-flex items-center gap-2 rounded-2xl bg-gold-400 px-6 py-3 text-sm font-bold text-ink shadow-lg transition hover:bg-gold-300 active:scale-95"
      >
        <Icon name="sparkles" className="h-4 w-4" />
        {t('plan.upgradeToPremium')}
      </Link>
    </div>
  );
}

/** "12 / 150" usage bar, for limited quantities. */
export function UsageBar({ used, max, label }: { used: number; max: number; label: string }) {
  const ratio = Math.min(1, used / Math.max(1, max));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-ink/70">{label}</span>
        <span dir="ltr" className={cn('tabular-nums font-bold', ratio >= 1 ? 'text-red-600' : ratio >= 0.85 ? 'text-gold-700' : 'text-ink/60')}>
          {used} / {max}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-ink/10">
        <div
          className={cn('h-full rounded-full transition-all', ratio >= 1 ? 'bg-red-500' : ratio >= 0.85 ? 'bg-gold-500' : 'bg-maroon-500')}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  );
}
