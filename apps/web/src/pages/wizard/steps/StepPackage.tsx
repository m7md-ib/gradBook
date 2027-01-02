import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePackages } from '@/hooks/useCatalog';
import { Button } from '@/components/ui/Button';
import { PageSpinner } from '@/components/ui/Spinner';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/cn';

/** Features shown before "and N more", so cards stay short on phones. */
const VISIBLE_FEATURES = 5;

export function StepPackage({
  notebookType,
  selectedPackageId,
  onSelect,
  onSubmit,
  onBack,
  submitting,
  currentPackageSlug,
}: {
  notebookType: 'individual' | 'class';
  /** Marks the package the notebook already has (upgrade page). */
  currentPackageSlug?: string;
  selectedPackageId: string | null;
  onSelect: (id: string) => void;
  onSubmit: () => void;
  onBack: () => void;
  submitting: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { data: packages, isLoading } = usePackages();
  const [expanded, setExpanded] = useState<string | null>(null);

  const available = packages?.filter((p) => (notebookType === 'class' ? p.tier === 'class' : p.tier !== 'class')) ?? [];
  const upgrading = Boolean(currentPackageSlug);
  // On the upgrade page the notebook is already live, so the free package has nothing to add.
  const unavailable = (pkg: { priceCents: number }) => upgrading && pkg.priceCents === 0;
  const selected = available.find((p) => p.id === selectedPackageId);
  const selectedIsFree = selected?.priceCents === 0;

  // Nothing picked used to leave a greyed-out button that read as broken, and
  // people left here without activating. Start with a sensible choice: the
  // free package, or the only one there is (class notebooks).
  useEffect(() => {
    if (selectedPackageId || upgrading || available.length === 0) return;
    const start = available.find((p) => p.priceCents === 0) ?? available[0];
    if (start) onSelect(start.id);
  }, [selectedPackageId, upgrading, available, onSelect]);

  if (isLoading) return <PageSpinner />;

  const price = (pkg: { priceCents: number; currency: string }) =>
    pkg.priceCents === 0 ? t('plan.free') : formatCurrency(pkg.priceCents, pkg.currency, i18n.language);

  return (
    <div className="flex flex-col gap-6">
      <div className="text-center">
        <h3 className="font-heading-auto text-xl font-bold text-ink">
          {upgrading ? t('wizard.choosePackage') : t('wizard.packageHeading')}
        </h3>
        {!upgrading && (
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink/60">
            <span className="font-semibold text-emerald-700">✓ {t('wizard.packageSaved')}</span> {t('wizard.packageWhy')}
          </p>
        )}
        {available.length > 1 && <p className="mt-2 text-xs text-ink/45">{t('wizard.packageTapHint')}</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label={t('wizard.choosePackage')}>
        {available.map((pkg) => {
          const isSelected = selectedPackageId === pkg.id;
          const open = expanded === pkg.id;
          const features = open ? pkg.features : pkg.features.slice(0, VISIBLE_FEATURES);
          const hidden = pkg.features.length - VISIBLE_FEATURES;
          return (
            <div
              key={pkg.id}
              role="radio"
              aria-checked={isSelected}
              aria-label={`${i18n.language === 'ar' ? pkg.nameAr : pkg.nameEn} · ${price(pkg)}`}
              aria-disabled={unavailable(pkg)}
              tabIndex={unavailable(pkg) ? -1 : 0}
              onClick={() => !unavailable(pkg) && onSelect(pkg.id)}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !unavailable(pkg)) {
                  e.preventDefault();
                  onSelect(pkg.id);
                }
              }}
              className={cn(
                'relative flex cursor-pointer flex-col gap-3 rounded-3xl border-2 p-5 text-start outline-none transition-all focus-visible:ring-4 focus-visible:ring-maroon-200 active:scale-[0.99] sm:p-6',
                isSelected
                  ? 'border-maroon-600 bg-gradient-to-br from-maroon-50 to-white shadow-page-lg ring-4 ring-maroon-100'
                  : 'border-ink/10 bg-white hover:border-ink/25',
                unavailable(pkg) && 'cursor-not-allowed opacity-50',
              )}
            >
              {currentPackageSlug === pkg.slug && (
                <span className="absolute -top-3 rounded-full bg-ink px-3 py-1 text-[11px] font-bold text-white shadow ltr:left-4 rtl:right-4">
                  {t('plan.yourPlan')}
                </span>
              )}
              {/* A radio circle on every card, so it reads as something to pick. */}
              <span
                className={cn(
                  'absolute top-5 flex h-7 w-7 items-center justify-center rounded-full border-2 text-sm transition-colors ltr:right-5 rtl:left-5',
                  isSelected ? 'border-maroon-600 bg-maroon-600 text-white shadow-md' : 'border-ink/20 bg-white',
                )}
                aria-hidden
              >
                {isSelected && '✓'}
              </span>
              <h4 className="pe-9 font-heading-auto text-xl font-bold text-ink">
                {i18n.language === 'ar' ? pkg.nameAr : pkg.nameEn}
              </h4>
              <p className="text-2xl font-bold text-maroon-700">
                {price(pkg)}
                <span className="ms-2 text-sm font-medium text-ink/50">{t(`packageDuration.${pkg.duration}`, '')}</span>
              </p>
              <p className="text-sm text-ink/60">{i18n.language === 'ar' ? pkg.descriptionAr : pkg.descriptionEn}</p>
              <ul className="flex flex-col gap-1.5 text-sm text-ink/70">
                {features.map((f) => (
                  <li key={f} className="flex items-center gap-2">
                    <span className="text-maroon-600">✓</span>
                    {t(`packageFeatures.${f}`, f)}
                  </li>
                ))}
              </ul>
              {hidden > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(open ? null : pkg.id);
                  }}
                  className="self-start text-sm font-semibold text-maroon-700 underline-offset-4 hover:underline"
                >
                  {open ? t('wizard.packageLess') : t('wizard.packageMore', { count: hidden })}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {selected && !upgrading && (
        <p className="rounded-2xl bg-paper p-4 text-center text-sm leading-relaxed text-ink/70 ring-1 ring-ink/5">
          {selectedIsFree ? t('wizard.packageNextFree') : t('wizard.packageNextPaid')}
        </p>
      )}

      <div className="wizard-actions">
        <Button variant="outline" onClick={onBack}>
          {t('common.back')}
        </Button>
        <Button loading={submitting} disabled={!selected || unavailable(selected)} onClick={onSubmit}>
          {!selected
            ? t('wizard.packagePickFirst')
            : selectedIsFree
              ? t('plan.activateFree')
              : t('wizard.packageContinuePaid', { price: price(selected) })}
        </Button>
      </div>
    </div>
  );
}
