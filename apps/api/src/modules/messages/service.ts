import { and, desc, eq, gt, ilike, or, sql } from 'drizzle-orm';
import type { CreateMessageInput, MessageQuery, PaginationQuery } from '@daftar/shared';
import { paginate } from '@daftar/shared';
import { db } from '../../db/client.js';
import { messages, messageMedia, moderationActions } from '../../db/schema/index.js';
import type { Notebook } from '../../db/schema/notebooks.js';
import { sanitizePlainText } from '../../lib/sanitize.js';
import { containsProfanity } from '../../lib/profanity.js';
import { ApiError } from '../../lib/errors.js';
import { countPlanMessages, getNotebookPlan, planLimitError } from '../notebooks/plan.js';
import { assignPageNumber } from './pagination.js';
import { getStorageProvider } from '../../storage/index.js';

/**
 * Public URL for a message photo. Rows written before the photo-key fix hold
 * a full URL instead of a storage key; serve those as-is rather than
 * prefixing the storage base URL a second time.
 */
export function messagePhotoUrl(fileKey: string): string {
  return /^https?:\/\//.test(fileKey) ? fileKey : getStorageProvider().getPublicUrl(fileKey);
}

export interface SubmitterMeta {
  ipHash: string;
  fingerprint: string;
}

const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

export async function createMessage(
  notebook: Notebook,
  input: Omit<CreateMessageInput, 'photoUrl'>,
  meta: SubmitterMeta,
  /** Storage key of an already-uploaded photo (never a client-supplied value). */
  photoKey?: string,
) {
  const authorName = sanitizePlainText(input.authorName);
  const body = sanitizePlainText(input.body);

  if (!body) throw ApiError.badRequest('لا يمكن إرسال رسالة فارغة');

  const plan = await getNotebookPlan(notebook);
  if (plan.maxMessages !== null && (await countPlanMessages(notebook.id)) >= plan.maxMessages) {
    throw planLimitError('وصل هذا الدفتر للحد الأقصى من الرسائل في باقته.');
  }

  const recentDuplicate = await db.query.messages.findFirst({
    where: and(
      eq(messages.notebookId, notebook.id),
      eq(messages.submitterFingerprint, meta.fingerprint),
      eq(messages.body, body),
      gt(messages.createdAt, new Date(Date.now() - DUPLICATE_WINDOW_MS)),
    ),
  });
  if (recentDuplicate) {
    throw ApiError.conflict('تم إرسال هذه الرسالة بالفعل قبل قليل');
  }

  const flaggedByProfanity = containsProfanity(body) || containsProfanity(authorName);
  const status = notebook.approvalMode === 'auto' && !flaggedByProfanity ? 'approved' : 'pending';
  const photoFileKey = notebook.allowPhotos ? (photoKey ?? null) : null;

  const result = await db.transaction(async (tx) => {
    const [message] = await tx
      .insert(messages)
      .values({
        notebookId: notebook.id,
        targetGraduateId: input.targetGraduateId,
        authorName,
        body,
        relationship: input.relationship,
        reaction: input.reaction,
        status,
        submitterIpHash: meta.ipHash,
        submitterFingerprint: meta.fingerprint,
      })
      .returning();

    if (!message) throw ApiError.internal();

    if (status === 'approved') {
      await assignPageNumber(tx as unknown as typeof db, notebook.id, message.id);
    }

    return message;
  });

  if (photoFileKey) {
    await db.insert(messageMedia).values({ messageId: result.id, kind: 'photo', fileKey: photoFileKey });
  }

  return result;
}

export async function listPublicApproved(
  notebookId: string,
  pagination: PaginationQuery,
  targetGraduateId?: string,
) {
  const conditions = [eq(messages.notebookId, notebookId), eq(messages.status, 'approved')];
  if (targetGraduateId) conditions.push(eq(messages.targetGraduateId, targetGraduateId));

  const where = and(...conditions);
  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(messages).where(where);

  const items = await db.query.messages.findMany({
    where,
    with: { media: true },
    // Chronological (when it was written), not messages.pageNumber (when it
    // was approved) — a manually-moderated notebook approves newest-first
    // (matching the owner's moderation queue order), which would otherwise
    // hand early pages to the most recent messages and read backwards.
    orderBy: [messages.createdAt],
    limit: pagination.pageSize,
    offset: (pagination.page - 1) * pagination.pageSize,
  });

  return paginate(items, pagination.page, pagination.pageSize, Number(total));
}

export async function listForOwner(notebookId: string, query: MessageQuery, pagination: PaginationQuery) {
  const conditions = [eq(messages.notebookId, notebookId)];
  if (query.status) conditions.push(eq(messages.status, query.status));
  if (query.featured !== undefined) conditions.push(eq(messages.featured, query.featured));
  if (query.search) {
    conditions.push(
      or(ilike(messages.authorName, `%${query.search}%`), ilike(messages.body, `%${query.search}%`))!,
    );
  }

  const where = and(...conditions);
  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(messages).where(where);

  const rows = await db.query.messages.findMany({
    where,
    with: { media: true },
    orderBy: [desc(messages.createdAt)],
    limit: pagination.pageSize,
    offset: (pagination.page - 1) * pagination.pageSize,
  });
  // The dashboard renders `photoUrl` (same shape as the public feed).
  const items = rows.map((m) => ({ ...m, photoUrl: m.media[0] ? messagePhotoUrl(m.media[0].fileKey) : null }));

  return paginate(items, pagination.page, pagination.pageSize, Number(total));
}

export async function moderateMessage(
  notebookId: string,
  messageId: string,
  actorUserId: string,
  status: 'approved' | 'hidden' | 'deleted',
) {
  const message = await db.query.messages.findFirst({
    where: and(eq(messages.id, messageId), eq(messages.notebookId, notebookId)),
  });
  if (!message) throw ApiError.notFound('الرسالة غير موجودة');

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(messages)
      .set({ status, updatedAt: new Date() })
      .where(eq(messages.id, messageId))
      .returning();

    if (status === 'approved' && message.pageNumber === null) {
      await assignPageNumber(tx as unknown as typeof db, notebookId, messageId);
    }

    await tx.insert(moderationActions).values({
      notebookId,
      actorUserId,
      actionType: status === 'approved' ? 'approve' : status === 'hidden' ? 'hide' : 'delete',
      targetType: 'message',
      targetId: messageId,
    });

    return row;
  });

  return updated;
}

export async function setFeatured(notebookId: string, messageId: string, actorUserId: string, featured: boolean) {
  const [message] = await db
    .update(messages)
    .set({ featured, updatedAt: new Date() })
    .where(and(eq(messages.id, messageId), eq(messages.notebookId, notebookId)))
    .returning();

  if (!message) throw ApiError.notFound('الرسالة غير موجودة');

  await db.insert(moderationActions).values({
    notebookId,
    actorUserId,
    actionType: featured ? 'feature' : 'unfeature',
    targetType: 'message',
    targetId: messageId,
  });

  return message;
}

export async function countApprovedMessages(notebookId: string): Promise<number> {
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)` })
    .from(messages)
    .where(and(eq(messages.notebookId, notebookId), eq(messages.status, 'approved')));
  return Number(total);
}
