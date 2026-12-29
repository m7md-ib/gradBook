import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { usePackages } from '@/hooks/useCatalog';
import { useCreateOrder } from '@/hooks/useCommerce';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { formatCurrency } from '@/lib/format';
import { getApiErrorMessage } from '@/api/client';
import type { NotebookDto } from '@/types/api';

/**
 * One-tap upgrade from the basic plan to premium: places the premium order and
 * opens its checkout, where the upgrade request goes to us on WhatsApp.
 */
export function UpgradeCard({ notebook }: { notebook: NotebookDto }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { data: packages } = usePackages();
  const createOrder = useCreateOrder();

  const premium = packages?.find((p) => p.tier === 'premium');
  const onBasic = notebook.type === 'individual' && notebook.status === 'active' && notebook.plan?.tier === 'basic';
  if (!premium || !onBasic) return null;

  const basicFeatures = new Set(notebook.plan?.features ?? []);
  const extras = premium.features.filter((f) => !basicFeatures.has(f)).slice(0, 4);
  const name = i18n.language === 'en' ? premium.nameEn : premium.nameAr;

  async function upgrade() {
    try {
      const { order } = await createOrder.mutateAsync({ notebookId: notebook.id, packageId: premium!.id });
      navigate(`/checkout/${order.id}?upgrade=1`);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.15 }}
      className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-night-800 via-maroon-700 to-maroon-600 p-5 text-white shadow-book sm:p-6"
    >
      <div className="absolute -top-16 h-44 w-44 rounded-full bg-gold-400/30 blur-3xl ltr:-right-10 rtl:-left-10" aria-hidden />
      <div className="relative flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-gold-200 ring-1 ring-white/20">
          <Icon name="sparkles" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-heading-auto text-xl font-bold text-gold-100">{t('plan.upgradeCardTitle', { name })}</h2>
          <p className="mt-1 text-sm text-white/75">
            {t('plan.upgradeCardPrice', { price: formatCurrency(premium.priceCents, premium.currency, i18n.language) })}
          </p>
        </div>
      </div>
      {extras.length > 0 && (
        <ul className="relative mt-4 grid grid-cols-2 gap-2 text-sm text-white/85">
          {extras.map((f) => (
            <li key={f} className="flex items-center gap-1.5">
              <span className="text-gold-300">✓</span>
              {t(`packageFeatures.${f}`, f)}
            </li>
          ))}
        </ul>
      )}
      <Button
        loading={createOrder.isPending}
        onClick={upgrade}
        className="relative mt-5 w-full bg-gold-400 text-ink hover:bg-gold-300"
      >
        {t('plan.upgradeCardCta')}
      </Button>
    </motion.section>
  );
}
