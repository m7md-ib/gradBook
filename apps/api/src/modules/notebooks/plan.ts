import { and, count, desc, eq, ne } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { galleryItems, messages, orders, packages } from '../../db/schema/index.js';
import type { Notebook } from '../../db/schema/notebooks.js';
import { ApiError } from '../../lib/errors.js';

/**
 * What a notebook's package allows. The package is the one on its latest
 * paid order; a notebook with none yet (still a draft) gets the entry plan
 * for its type, so nothing beyond it can be switched on before paying.
 *
 *   basic   (أساسية) one graduate, 150 messages, no music / memories / detailed stats
 *   premium (مميزة)  everything, unlimited messages, 100 memory photos
 *   class   (الدفعة)  everything, up to 60 graduates, 300 memory photos
 */
export interface NotebookPlan {
  tier: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  features: string[];
  maxMessages: number | null;
  maxGalleryItems: number | null;
  maxGraduates: number;
  /** Feature flags the app checks, derived from `features`. */
  music: boolean;
  memories: boolean;
  statistics: boolean;
}

type PackageRow = typeof packages.$inferSelect;

function toPlan(pkg: PackageRow): NotebookPlan {
  const features = pkg.features ?? [];
  return {
    tier: pkg.tier,
    slug: pkg.slug,
    nameAr: pkg.nameAr,
    nameEn: pkg.nameEn,
    features,
    maxMessages: pkg.maxMessages,
    maxGalleryItems: pkg.maxGalleryItems,
    maxGraduates: pkg.maxGraduates,
    music: features.includes('music'),
    memories: features.includes('photo_memories'),
    statistics: features.includes('statistics'),
  };
}

/** Nothing is allowed beyond a single graduate and messages when no package exists at all. */
const MINIMAL_PLAN: NotebookPlan = {
  tier: 'basic',
  slug: 'basic',
  nameAr: 'أساسية',
  nameEn: 'Basic',
  features: [],
  maxMessages: 150,
  maxGalleryItems: 0,
  maxGraduates: 1,
  music: false,
  memories: false,
  statistics: false,
};

export async function getNotebookPlan(notebook: Pick<Notebook, 'id' | 'type'>): Promise<NotebookPlan> {
  const [paid] = await db
    .select({ pkg: packages })
    .from(orders)
    .innerJoin(packages, eq(orders.packageId, packages.id))
    .where(and(eq(orders.notebookId, notebook.id), eq(orders.status, 'paid')))
    .orderBy(desc(orders.updatedAt))
    .limit(1);
  if (paid) return toPlan(paid.pkg);

  const entryTier = notebook.type === 'class' ? 'class' : 'basic';
  const entry = await db.query.packages.findFirst({ where: eq(packages.tier, entryTier) });
  return entry ? toPlan(entry) : MINIMAL_PLAN;
}

/** Messages that count toward the plan's limit (deleted ones free their slot). */
export async function countPlanMessages(notebookId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(messages)
    .where(and(eq(messages.notebookId, notebookId), ne(messages.status, 'deleted')));
  return row?.n ?? 0;
}

export async function countGalleryItems(notebookId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(galleryItems).where(eq(galleryItems.notebookId, notebookId));
  return row?.n ?? 0;
}

export function planFeatureError(featureAr: string) {
  return new ApiError(403, 'feature_not_in_plan', `${featureAr} متوفر بالباقة المميزة. رقّي باقتك لتفعيله.`);
}

export function planLimitError(message: string) {
  return new ApiError(403, 'plan_limit_reached', message);
}

/** Plan plus current usage, for the owner's dashboard. */
export async function planWithUsage(notebook: Pick<Notebook, 'id' | 'type'>) {
  const [plan, messagesUsed, galleryUsed] = await Promise.all([
    getNotebookPlan(notebook),
    countPlanMessages(notebook.id),
    countGalleryItems(notebook.id),
  ]);
  return { ...plan, messagesUsed, galleryUsed };
}
