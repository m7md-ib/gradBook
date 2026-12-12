import { and, count, countDistinct, eq, sql } from 'drizzle-orm';
import type { NotebookStats } from '@daftar/shared';
import { db } from '../../db/client.js';
import { messages, analyticsEvents, qrCodes } from '../../db/schema/index.js';
import { getNotebookForOwner } from './service.js';
import { getNotebookPlan } from './plan.js';

export async function getNotebookStats(notebookId: string, userId: string): Promise<NotebookStats> {
  const notebook = await getNotebookForOwner(notebookId, userId);
  const plan = await getNotebookPlan(notebook);

  const [[messageCounts], [visitorRow], [shareRow], qrRow, [mostActiveRow]] = await Promise.all([
    db
      .select({
        total: count(),
        pending: count(sql`CASE WHEN ${messages.status} = 'pending' THEN 1 END`),
        approved: count(sql`CASE WHEN ${messages.status} = 'approved' THEN 1 END`),
      })
      .from(messages)
      .where(eq(messages.notebookId, notebookId)),
    db
      .select({ visitors: countDistinct(analyticsEvents.visitorHash) })
      .from(analyticsEvents)
      .where(and(eq(analyticsEvents.notebookId, notebookId), eq(analyticsEvents.type, 'notebook_view'))),
    db
      .select({ clicks: count() })
      .from(analyticsEvents)
      .where(and(eq(analyticsEvents.notebookId, notebookId), eq(analyticsEvents.type, 'share_click'))),
    db.query.qrCodes.findFirst({ where: eq(qrCodes.notebookId, notebookId) }),
    db
      .select({
        day: sql<string>`to_char(${analyticsEvents.createdAt}, 'YYYY-MM-DD')`,
        total: count(),
      })
      .from(analyticsEvents)
      .where(eq(analyticsEvents.notebookId, notebookId))
      .groupBy(sql`1`)
      .orderBy(sql`2 DESC`)
      .limit(1),
  ]);

  return {
    totalMessages: messageCounts?.total ?? 0,
    pendingMessages: messageCounts?.pending ?? 0,
    approvedMessages: messageCounts?.approved ?? 0,
    totalVisitors: plan.statistics ? visitorRow?.visitors ?? 0 : null,
    qrScans: plan.statistics ? qrRow?.scanCount ?? 0 : null,
    shareClicks: plan.statistics ? shareRow?.clicks ?? 0 : null,
    mostActiveDay: plan.statistics ? mostActiveRow?.day ?? null : null,
    detailedStatsLocked: !plan.statistics,
  };
}
