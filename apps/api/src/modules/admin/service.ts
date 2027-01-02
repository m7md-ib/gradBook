import crypto from 'node:crypto';
import { and, count, desc, eq, gt, ilike, inArray, isNull, ne, or, sql, sum } from 'drizzle-orm';
import type { PaginationQuery, ThemeCategory } from '@daftar/shared';
import { paginate, slugify } from '@daftar/shared';
import { db } from '../../db/client.js';
import { getStorageProvider } from '../../storage/index.js';
import {
  users,
  notebooks,
  graduates,
  messages,
  orders,
  reports,
  packages,
  notebookThemes,
  coverTemplates,
  platformSettings,
  analyticsEvents,
  moderationActions,
  refreshTokens,
  auditLogs,
  payments,
} from '../../db/schema/index.js';
import { ApiError } from '../../lib/errors.js';
import { hashPassword } from '../../auth/password.js';

// The seeded showcase notebook (see db/seed.ts seedDemoNotebook) is a fictional
// graduate with a simulated paid order — it must never count toward the
// owner's real platform metrics.
const DEMO_NOTEBOOK_SLUG = 'sara-2026';

/**
 * What needs the admin's hands right now: manual transfers waiting to be
 * confirmed (other providers' pending orders are just abandoned checkouts)
 * and open abuse reports. Polled by the admin layout for its nav badges.
 */
export async function getAttentionCounts() {
  const [[pending], [open]] = await Promise.all([
    db
      .select({ total: count() })
      .from(orders)
      .innerJoin(payments, eq(payments.orderId, orders.id))
      .where(and(eq(orders.status, 'pending'), eq(payments.provider, 'manual'))),
    db.select({ total: count() }).from(reports).where(eq(reports.status, 'open')),
  ]);
  return { pendingOrders: Number(pending?.total ?? 0), openReports: Number(open?.total ?? 0) };
}

export async function getPlatformStats() {
  const demoNotebook = await db.query.notebooks.findFirst({
    where: eq(notebooks.slug, DEMO_NOTEBOOK_SLUG),
    columns: { id: true },
  });
  const demoNotebookId = demoNotebook?.id;
  const excludeDemoNotebook = demoNotebookId ? ne(notebooks.id, demoNotebookId) : undefined;
  const excludeDemoGraduate = demoNotebookId ? ne(graduates.notebookId, demoNotebookId) : undefined;
  const excludeDemoMessage = demoNotebookId ? ne(messages.notebookId, demoNotebookId) : undefined;
  const excludeDemoVisitor = demoNotebookId ? ne(analyticsEvents.notebookId, demoNotebookId) : undefined;
  const excludeDemoOrder = demoNotebookId ? ne(orders.notebookId, demoNotebookId) : undefined;

  const [[notebookTotals], [graduateTotals], [messageTotals], [visitorTotals], [revenueTotals]] =
    await Promise.all([
      db
        .select({
          total: count(),
          // Same lazy-expiry caveat as listNotebooks above: a stale 'active'
          // row whose expiresAt already passed must not count as active.
          active: count(
            sql`CASE WHEN ${notebooks.status} = 'active' AND (${notebooks.expiresAt} IS NULL OR ${notebooks.expiresAt} > NOW()) THEN 1 END`,
          ),
        })
        .from(notebooks)
        .where(excludeDemoNotebook),
      db.select({ total: count() }).from(graduates).where(excludeDemoGraduate),
      db.select({ total: count() }).from(messages).where(excludeDemoMessage),
      db
        .select({ total: count(sql`DISTINCT ${analyticsEvents.visitorHash}`) })
        .from(analyticsEvents)
        .where(excludeDemoVisitor),
      db
        .select({ total: sum(orders.amountCents), currency: sql<string | null>`max(${orders.currency})` })
        .from(orders)
        .where(and(eq(orders.status, 'paid'), excludeDemoOrder)),
    ]);

  const popularThemes = await db
    .select({ themeSlug: notebooks.themeSlug, total: count() })
    .from(notebooks)
    .where(excludeDemoNotebook)
    .groupBy(notebooks.themeSlug)
    .orderBy(desc(count()))
    .limit(5);

  return {
    totalNotebooks: notebookTotals?.total ?? 0,
    activeNotebooks: notebookTotals?.active ?? 0,
    totalGraduates: graduateTotals?.total ?? 0,
    totalMessages: messageTotals?.total ?? 0,
    totalVisitors: visitorTotals?.total ?? 0,
    revenueCents: Number(revenueTotals?.total ?? 0),
    revenueCurrency: revenueTotals?.currency ?? 'JOD',
    popularThemes,
  };
}

export async function listUsers(pagination: PaginationQuery, search?: string) {
  const where = search ? ilike(users.email, `%${search}%`) : undefined;
  const [{ total }] = await db.select({ total: count() }).from(users).where(where);
  const items = await db.query.users.findMany({
    where,
    orderBy: [desc(users.createdAt)],
    limit: pagination.pageSize,
    offset: (pagination.page - 1) * pagination.pageSize,
    columns: { passwordHash: false },
  });
  return paginate(items, pagination.page, pagination.pageSize, Number(total));
}

// Lowercase + digits without look-alikes (0/o, 1/l/i): the admin reads this
// out or pastes it into WhatsApp, and the user types it back in on a phone.
const TEMP_PASSWORD_LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const TEMP_PASSWORD_DIGITS = '23456789';

function generateTemporaryPassword(): string {
  const pick = (alphabet: string) => alphabet[crypto.randomInt(alphabet.length)];
  // 5 letter+digit pairs (10 chars), so it always satisfies passwordSchema
  // (≥8 chars, at least one letter and one digit).
  return [...Array(5)].map(() => pick(TEMP_PASSWORD_LETTERS) + pick(TEMP_PASSWORD_DIGITS)).join('');
}

/**
 * Admin-assisted password recovery (there's no outgoing email): the user asks
 * for help over WhatsApp/email, the admin issues a one-off temporary password
 * here and passes it on, and the user changes it from their settings. Every
 * existing session is signed out. Admin accounts are excluded on purpose —
 * they change their own password from Admin → Settings.
 */
export async function resetUserPassword(userId: string, actorUserId: string) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { id: true, role: true } });
  if (!user) throw ApiError.notFound('المستخدم غير موجود');
  if (user.role === 'admin') throw ApiError.forbidden('لا يمكن إعادة تعيين كلمة مرور حساب أدمن من هنا');

  const temporaryPassword = generateTemporaryPassword();
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(temporaryPassword), updatedAt: new Date() })
    .where(eq(users.id, userId));
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.userId, userId));
  await db.insert(auditLogs).values({ actorUserId, action: 'user.reset_password', entityType: 'user', entityId: userId });

  return { temporaryPassword };
}

export async function setUserBlocked(userId: string, blocked: boolean) {
  const [user] = await db
    .update(users)
    .set({ blockedAt: blocked ? new Date() : null, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({ id: users.id, email: users.email, blockedAt: users.blockedAt });
  if (!user) throw ApiError.notFound('المستخدم غير موجود');
  return user;
}

type NotebookStatusValue = 'draft' | 'pending_payment' | 'active' | 'expired';

export async function listNotebooks(pagination: PaginationQuery, status?: string) {
  // A notebook's `status` column only flips from 'active' to 'expired' lazily,
  // the next time someone actually opens it (see withExpiryCheck) — an
  // untouched expired notebook can sit as 'active' in the DB indefinitely, so
  // an "active" filter here must also check expiresAt directly.
  const where =
    status === 'active'
      ? and(eq(notebooks.status, 'active'), or(isNull(notebooks.expiresAt), gt(notebooks.expiresAt, new Date())))
      : status
        ? eq(notebooks.status, status as NotebookStatusValue)
        : undefined;
  const [{ total }] = await db.select({ total: count() }).from(notebooks).where(where);
  const items = await db.query.notebooks.findMany({
    where,
    with: { graduates: true, owner: { columns: { email: true, fullName: true } } },
    orderBy: [desc(notebooks.createdAt)],
    limit: pagination.pageSize,
    offset: (pagination.page - 1) * pagination.pageSize,
  });

  // Where each notebook stands commercially (no package picked, waiting on a
  // transfer, paid) and how much it is used, so the admin sees every signup,
  // not only the ones that reached the orders page.
  const ids = items.map((n) => n.id);
  const orderRows = ids.length
    ? await db
        .select({
          notebookId: orders.notebookId,
          status: orders.status,
          createdAt: orders.createdAt,
          packageNameAr: packages.nameAr,
          packageSlug: packages.slug,
        })
        .from(orders)
        .innerJoin(packages, eq(orders.packageId, packages.id))
        .where(inArray(orders.notebookId, ids))
        .orderBy(desc(orders.createdAt))
    : [];
  const messageRows = ids.length
    ? await db
        .select({ notebookId: messages.notebookId, total: count() })
        .from(messages)
        .where(inArray(messages.notebookId, ids))
        .groupBy(messages.notebookId)
    : [];

  const withState = items.map((nb) => {
    const own = orderRows.filter((o) => o.notebookId === nb.id);
    const paid = own.find((o) => o.status === 'paid');
    const latest = own[0];
    return {
      ...nb,
      latestOrder: latest ? { status: latest.status, packageNameAr: latest.packageNameAr, packageSlug: latest.packageSlug } : null,
      paidPackageNameAr: paid?.packageNameAr ?? null,
      messageCount: Number(messageRows.find((m) => m.notebookId === nb.id)?.total ?? 0),
    };
  });
  return paginate(withState, pagination.page, pagination.pageSize, Number(total));
}

export async function forceNotebookStatus(
  notebookId: string,
  status: 'active' | 'expired' | 'draft',
  actorUserId: string,
) {
  const [notebook] = await db
    .update(notebooks)
    .set({ status, updatedAt: new Date() })
    .where(eq(notebooks.id, notebookId))
    .returning();
  if (!notebook) throw ApiError.notFound('الدفتر غير موجود');

  await db.insert(moderationActions).values({
    notebookId,
    actorUserId,
    actionType: status === 'active' ? 'approve' : 'hide',
    targetType: 'notebook',
    targetId: notebookId,
    reason: `admin_force_status:${status}`,
  });

  return notebook;
}

export async function listOrders(pagination: PaginationQuery) {
  const [{ total }] = await db.select({ total: count() }).from(orders);
  const items = await db.query.orders.findMany({
    with: {
      package: true,
      payments: true,
      user: { columns: { email: true, fullName: true } },
      notebook: { columns: { slug: true, status: true } },
    },
    orderBy: [desc(orders.createdAt)],
    limit: pagination.pageSize,
    offset: (pagination.page - 1) * pagination.pageSize,
  });
  return paginate(items, pagination.page, pagination.pageSize, Number(total));
}

export async function listAllReports(pagination: PaginationQuery) {
  const [{ total }] = await db.select({ total: count() }).from(reports);
  const items = await db.query.reports.findMany({
    orderBy: [desc(reports.createdAt)],
    limit: pagination.pageSize,
    offset: (pagination.page - 1) * pagination.pageSize,
  });
  return paginate(items, pagination.page, pagination.pageSize, Number(total));
}

export async function adminResolveReport(reportId: string, actorUserId: string, status: 'dismissed' | 'actioned') {
  const report = await db.query.reports.findFirst({ where: eq(reports.id, reportId) });
  if (!report) throw ApiError.notFound('البلاغ غير موجود');

  const [updated] = await db
    .update(reports)
    .set({ status, updatedAt: new Date() })
    .where(eq(reports.id, reportId))
    .returning();

  await db.insert(moderationActions).values({
    notebookId: report.notebookId,
    actorUserId,
    actionType: status === 'dismissed' ? 'dismiss_report' : 'hide',
    targetType: report.targetType,
    targetId: report.targetId,
  });

  return updated;
}

export async function listPackagesAdmin() {
  return db.query.packages.findMany({ orderBy: (t, { asc }) => [asc(t.sortOrder)] });
}

export async function updatePackage(
  packageId: string,
  input: Partial<{ priceCents: number; active: boolean; nameAr: string; nameEn: string; sortOrder: number }>,
) {
  const [updated] = await db
    .update(packages)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(packages.id, packageId))
    .returning();
  if (!updated) throw ApiError.notFound('الباقة غير موجودة');
  return updated;
}

export async function listThemesAdmin() {
  return db.query.notebookThemes.findMany();
}

export interface CreateThemeInput {
  slug: string;
  category: ThemeCategory;
  nameAr: string;
  nameEn: string;
  paperColor: string;
  accentColor: string;
  inkColor: string;
  headingFont: string;
  bodyFont: string;
  coverGradientFrom: string;
  coverGradientTo: string;
}

/**
 * Turns whatever the admin typed (or, if blank, the English/Arabic name) into
 * a valid unique slug — admins kept getting a bare 400 for "Gold Theme" or an
 * Arabic identifier. Appends -2, -3… when it's taken.
 */
async function uniqueSlug(raw: string | undefined, names: string[], exists: (slug: string) => Promise<boolean>) {
  const base = slugify([raw, ...names].find((v) => v && v.trim()) ?? 'item');
  let candidate = base;
  for (let n = 2; await exists(candidate); n += 1) candidate = `${base}-${n}`;
  return candidate;
}

export async function createTheme(input: Omit<CreateThemeInput, 'slug'> & { slug?: string }) {
  const slug = await uniqueSlug(input.slug, [input.nameEn, input.nameAr], async (candidate) =>
    Boolean(await db.query.notebookThemes.findFirst({ where: eq(notebookThemes.slug, candidate) })),
  );

  const [created] = await db.insert(notebookThemes).values({ ...input, slug }).returning();
  if (!created) throw ApiError.internal();
  return created;
}

export async function updateTheme(slug: string, input: Partial<{ active: boolean; nameAr: string; nameEn: string }>) {
  const [updated] = await db
    .update(notebookThemes)
    .set(input)
    .where(eq(notebookThemes.slug, slug))
    .returning();
  if (!updated) throw ApiError.notFound('التصميم غير موجود');
  return updated;
}

export async function deleteTheme(slug: string) {
  try {
    const [deleted] = await db.delete(notebookThemes).where(eq(notebookThemes.slug, slug)).returning();
    if (!deleted) throw ApiError.notFound('التصميم غير موجود');
    return deleted;
  } catch (error) {
    // Postgres foreign_key_violation: notebooks.theme_slug references this row.
    if (error && typeof error === 'object' && 'code' in error && error.code === '23503') {
      throw ApiError.conflict('لا يمكن حذف هذا التصميم لأنه مستخدم في دفتر واحد أو أكثر — عطّله بدلاً من حذفه');
    }
    throw error;
  }
}

export async function listCoverTemplatesAdmin() {
  return db.query.coverTemplates.findMany();
}

export interface CreateCoverTemplateInput {
  slug: string;
  category: ThemeCategory;
  nameAr: string;
  nameEn: string;
  imageKey: string;
  thumbnailKey: string;
  sortOrder?: number;
}

export async function createCoverTemplate(input: Omit<CreateCoverTemplateInput, 'slug'> & { slug?: string }) {
  const slug = await uniqueSlug(input.slug, [input.nameEn, input.nameAr], async (candidate) =>
    Boolean(await db.query.coverTemplates.findFirst({ where: eq(coverTemplates.slug, candidate) })),
  );

  const [created] = await db.insert(coverTemplates).values({ ...input, slug }).returning();
  if (!created) throw ApiError.internal();
  return created;
}

export async function updateCoverTemplate(
  id: string,
  input: Partial<{ active: boolean; sortOrder: number; nameAr: string; nameEn: string }>,
) {
  const [updated] = await db
    .update(coverTemplates)
    .set(input)
    .where(eq(coverTemplates.id, id))
    .returning();
  if (!updated) throw ApiError.notFound('القالب غير موجود');
  return updated;
}

export async function deleteCoverTemplate(id: string) {
  const [deleted] = await db.delete(coverTemplates).where(eq(coverTemplates.id, id)).returning();
  if (!deleted) throw ApiError.notFound('القالب غير موجود');
  // Notebooks reference a template by slug with no foreign key (a notebook
  // whose template was deleted just shows no cover image — see
  // resolveCoverImageUrl), so there's no FK violation to handle here.

  const storage = getStorageProvider();
  await Promise.all([storage.delete(deleted.imageKey), storage.delete(deleted.thumbnailKey)]);

  return deleted;
}

export async function getSettings() {
  return db.query.platformSettings.findMany();
}

export async function upsertSetting(key: string, value: unknown) {
  const [row] = await db
    .insert(platformSettings)
    .values({ key, value: value as object })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: value as object, updatedAt: new Date() } })
    .returning();
  return row;
}
