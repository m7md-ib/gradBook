import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAdminNotebooks, useForceNotebookStatus } from '@/hooks/useAdmin';
import { Select } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { PageSpinner } from '@/components/ui/Spinner';
import { getApiErrorMessage } from '@/api/client';
import type { AdminNotebookDto } from '@/api/endpoints/admin';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/cn';

const STATUS_STYLE: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-800',
  draft: 'bg-ink/10 text-ink/70',
  pending_payment: 'bg-gold-100 text-ink/80',
  expired: 'bg-maroon-50 text-maroon-700',
};

/** Where the notebook stands on payment, in plain words for the admin. */
function packageState(nb: AdminNotebookDto): { text: string; tone: string } {
  const waiting = nb.latestOrder?.status === 'pending' ? nb.latestOrder.packageNameAr : null;
  if (nb.paidPackageNameAr && waiting)
    return { text: `باقة ${nb.paidPackageNameAr} · طلب ترقية لباقة ${waiting} بانتظار تأكيدك`, tone: 'text-gold-700 font-bold' };
  if (nb.paidPackageNameAr) return { text: `باقة ${nb.paidPackageNameAr}`, tone: 'text-emerald-700' };
  if (waiting) return { text: `طلب ${waiting} بانتظار تأكيدك`, tone: 'text-gold-700 font-bold' };
  if (nb.status === 'active') return { text: 'مفعّل يدوياً (بدون طلب)', tone: 'text-ink/60' };
  if (nb.latestOrder) return { text: `آخر طلب: ${nb.latestOrder.packageNameAr} (ملغي)`, tone: 'text-ink/50' };
  return { text: 'ما اختار باقة بعد', tone: 'text-maroon-700' };
}

export default function AdminNotebooksPage() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, isLoading } = useAdminNotebooks(page, status || undefined);
  const forceStatus = useForceNotebookStatus();

  async function setNotebookStatus(id: string, next: 'active' | 'expired' | 'draft') {
    try {
      await forceStatus.mutateAsync({ id, status: next });
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading-auto text-2xl font-bold text-ink">{t('admin.notebooks')}</h1>
          {data && <p className="mt-1 text-sm text-ink/60">العدد: {data.total}</p>}
        </div>
        <Select
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          className="max-w-xs"
          options={[
            { value: '', label: 'كل الحالات' },
            { value: 'draft', label: 'غير مفعّل' },
            { value: 'pending_payment', label: 'بانتظار الدفع' },
            { value: 'active', label: 'مفعّل' },
            { value: 'expired', label: 'منتهي' },
          ]}
        />
      </div>

      {isLoading ? (
        <PageSpinner />
      ) : data?.items.length === 0 ? (
        <p className="rounded-xl bg-white/70 p-6 text-center text-ink/60">ما في دفاتر.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {data?.items.map((nb) => {
            const name = nb.type === 'class' ? nb.title ?? nb.slug : nb.graduates?.[0]?.fullName ?? nb.title ?? nb.slug;
            const state = packageState(nb);
            return (
              <div key={nb.id} className="flex flex-col gap-3 rounded-xl bg-white/80 p-4 shadow-page sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-heading-auto font-bold text-ink">{name}</span>
                    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold', STATUS_STYLE[nb.status] ?? STATUS_STYLE.draft)}>
                      {t(`dashboard.status.${nb.status}`, nb.status)}
                    </span>
                    <span className="rounded-full bg-ink/5 px-2 py-0.5 text-[11px] text-ink/60">
                      {nb.type === 'class' ? 'دفتر صف' : 'فردي'}
                    </span>
                  </div>
                  {nb.owner && (
                    <div className="mt-1 text-sm text-ink/70">
                      {nb.owner.fullName} ·{' '}
                      <a href={`mailto:${nb.owner.email}`} dir="ltr" className="text-ink/60 underline-offset-2 hover:underline">
                        {nb.owner.email}
                      </a>
                    </div>
                  )}
                  <div className={cn('mt-1 text-sm', state.tone)}>{state.text}</div>
                  <div className="mt-1 text-xs text-ink/50">
                    انعمل {formatDate(nb.createdAt, i18n.language)} · {nb.messageCount} رسالة
                    {nb.expiresAt && ` · ينتهي ${formatDate(nb.expiresAt, i18n.language)}`}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a href={`/d/${nb.slug}`} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="outline">
                      افتح الدفتر
                    </Button>
                  </a>
                  {nb.status !== 'active' && (
                    <Button size="sm" onClick={() => setNotebookStatus(nb.id, 'active')}>
                      تفعيل
                    </Button>
                  )}
                  {nb.status === 'active' && (
                    <Button size="sm" variant="danger" onClick={() => setNotebookStatus(nb.id, 'expired')}>
                      إنهاء الصلاحية
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            السابق
          </Button>
          <span className="text-sm text-ink/60">
            {page} / {data.totalPages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>
            التالي
          </Button>
        </div>
      )}
    </div>
  );
}
