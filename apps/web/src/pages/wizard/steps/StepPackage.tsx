import { useTranslation } from 'react-i18next';
import { usePackages } from '@/hooks/useCatalog';
import { Button } from '@/components/ui/Button';
import { PageSpinner } from '@/components/ui/Spinner';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/cn';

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

  if (isLoading) return <PageSpinner />;

  const available = packages?.filter((p) => (notebookType === 'class' ? p.tier === 'class' : p.tier !== 'class')) ?? [];
  // On the upgrade page the notebook is already live, so the free package has nothing to add.
  const unavailable = (pkg: { priceCents: number }) => Boolean(currentPackageSlug) && pkg.priceCents === 0;
  const selected = available.find((p) => p.id === selectedPackageId);
  const selectedIsFree = selected?.priceCents === 0;

  return (
    <div className="flex flex-col gap-6">
      <h3 className="text-center font-heading-auto text-xl font-bold text-ink">{t('wizard.choosePackage')}</h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {available.map((pkg) => (
          <button
            type="button"
            key={pkg.id}
            onClick={() => onSelect(pkg.id)}
            disabled={unavailable(pkg)}
            className={cn(
              'relative flex flex-col gap-3 rounded-3xl border-2 p-6 text-start transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50',
              selectedPackageId === pkg.id
                ? 'border-maroon-600 bg-gradient-to-br from-maroon-50 to-white shadow-page-lg ring-4 ring-maroon-100'
                : 'border-ink/10 bg-white hover:border-ink/25',
            )}
          >
            {currentPackageSlug === pkg.slug && (
              <span className="absolute -top-3 rounded-full bg-ink px-3 py-1 text-[11px] font-bold text-white shadow ltr:left-4 rtl:right-4">
                {t('plan.yourPlan')}
              </span>
            )}
            {selectedPackageId === pkg.id && (
              <span className="absolute top-4 flex h-7 w-7 items-center justify-center rounded-full bg-maroon-600 text-sm text-white shadow-md ltr:right-4 rtl:left-4">
                ✓
              </span>
            )}
            <h4 className="font-heading-auto text-xl font-bold text-ink">
              {i18n.language === 'ar' ? pkg.nameAr : pkg.nameEn}
            </h4>
            <p className="text-2xl font-bold text-maroon-700">
              {pkg.priceCents === 0 ? t('plan.free') : formatCurrency(pkg.priceCents, pkg.currency, i18n.language)}
              <span className="ms-2 text-sm font-medium text-ink/50">{t(`packageDuration.${pkg.duration}`, '')}</span>
            </p>
            <p className="text-sm text-ink/60">{i18n.language === 'ar' ? pkg.descriptionAr : pkg.descriptionEn}</p>
            <ul className="flex flex-col gap-1.5 text-sm text-ink/70">
              {pkg.features.map((f) => (
                <li key={f} className="flex items-center gap-2">
                  <span className="text-maroon-600">✓</span>
                  {t(`packageFeatures.${f}`, f)}
                </li>
              ))}
            </ul>
          </button>
        ))}
      </div>
      <div className="wizard-actions">
        <Button variant="outline" onClick={onBack}>
          {t('common.back')}
        </Button>
        <Button loading={submitting} disabled={!selected || unavailable(selected)} onClick={onSubmit}>
          {selectedIsFree ? t('plan.activateFree') : t('common.continue')}
        </Button>
      </div>
    </div>
  );
}
