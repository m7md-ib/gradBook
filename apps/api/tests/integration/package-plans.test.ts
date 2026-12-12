import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../../src/db/client.js';
import { packages } from '../../src/db/schema/index.js';
import { createAnonymousAgent, createAuthedAgent } from '../helpers/client.js';
import { activateNotebookForAgent, createNotebookForAgent } from '../helpers/notebooks.js';
import { ensureCatalogSeeded } from '../helpers/seed-catalog.js';

const OPEN_SETTINGS = { visibility: 'public', approvalMode: 'auto', allowPhotos: true, allowGallery: true, musicEnabled: true };

async function writeMessage(slug: string, body: string) {
  const { agent } = await createAnonymousAgent();
  return agent
    .post(`/api/public/notebooks/${slug}/messages`)
    .field('authorName', 'زائر')
    .field('body', body)
    .field('relationship', 'friend')
    .field('website', '');
}

describe('package plans', () => {
  // Limits are lowered for a test and restored afterwards (the catalog is shared).
  const original = new Map<string, { maxMessages: number | null; maxGraduates: number }>();

  beforeAll(async () => {
    await ensureCatalogSeeded();
    for (const slug of ['basic', 'class']) {
      const pkg = await db.query.packages.findFirst({ where: eq(packages.slug, slug) });
      original.set(slug, { maxMessages: pkg!.maxMessages, maxGraduates: pkg!.maxGraduates });
    }
  });

  afterAll(async () => {
    for (const [slug, limits] of original) {
      await db.update(packages).set(limits).where(eq(packages.slug, slug));
    }
  });

  it('basic: music, memories and detailed stats stay off; the plan is reported to the owner', async () => {
    const { agent } = await createAuthedAgent();
    const { notebook } = await createNotebookForAgent(agent);
    await activateNotebookForAgent(agent, notebook.id, 'basic');

    const own = await agent.get(`/api/notebooks/${notebook.id}`);
    expect(own.body.notebook?.plan ?? own.body.plan).toMatchObject({ tier: 'basic', music: false, memories: false, statistics: false });

    const settings = await agent.patch(`/api/notebooks/${notebook.id}/settings`).send(OPEN_SETTINGS);
    expect(settings.status).toBe(200);
    const saved = settings.body.notebook ?? settings.body;
    expect(saved.musicEnabled).toBe(false);
    expect(saved.allowGallery).toBe(false);

    const stats = await agent.get(`/api/notebooks/${notebook.id}/stats`);
    expect(stats.body.stats).toMatchObject({ totalVisitors: null, qrScans: null, detailedStatsLocked: true });

    const { agent: visitor } = await createAnonymousAgent();
    const pub = await visitor.get(`/api/public/notebooks/${notebook.slug}`);
    expect(pub.body).toMatchObject({ musicEnabled: false, allowGallery: false, acceptingMessages: true });
  });

  it('premium: the same switches stay on and stats are complete', async () => {
    const { agent } = await createAuthedAgent();
    const { notebook } = await createNotebookForAgent(agent);
    await activateNotebookForAgent(agent, notebook.id, 'premium');

    const settings = await agent.patch(`/api/notebooks/${notebook.id}/settings`).send(OPEN_SETTINGS);
    const saved = settings.body.notebook ?? settings.body;
    expect(saved.musicEnabled).toBe(true);
    expect(saved.allowGallery).toBe(true);

    const stats = await agent.get(`/api/notebooks/${notebook.id}/stats`);
    expect(stats.body.stats.detailedStatsLocked).toBe(false);
    expect(typeof stats.body.stats.totalVisitors).toBe('number');
  });

  it('stops accepting messages at the package limit', async () => {
    await db.update(packages).set({ maxMessages: 1 }).where(eq(packages.slug, 'basic'));
    const { agent } = await createAuthedAgent();
    const { notebook } = await createNotebookForAgent(agent);
    await activateNotebookForAgent(agent, notebook.id, 'basic');
    await agent.patch(`/api/notebooks/${notebook.id}/settings`).send({ ...OPEN_SETTINGS, musicEnabled: false });

    expect((await writeMessage(notebook.slug, 'أول رسالة، مبروك!')).status).toBe(201);
    const second = await writeMessage(notebook.slug, 'رسالة ثانية بعد الحد');
    expect(second.status).toBe(403);
    expect(second.body.error.code).toBe('plan_limit_reached');

    const { agent: visitor } = await createAnonymousAgent();
    expect((await visitor.get(`/api/public/notebooks/${notebook.slug}`)).body.acceptingMessages).toBe(false);
  });

  it('class: graduates are capped by the package', async () => {
    await db.update(packages).set({ maxGraduates: 2 }).where(eq(packages.slug, 'class'));
    const { agent } = await createAuthedAgent();
    const created = await agent.post('/api/notebooks').send({
      notebook: { type: 'class', themeSlug: 'classic-cream', title: 'دفعة التجربة' },
      graduate: { fullName: 'خريج أول', institution: 'الجامعة الأردنية', major: 'هندسة', graduationYear: 2026 },
    });
    expect(created.status).toBe(201);
    const notebookId = created.body.notebook.id;
    await activateNotebookForAgent(agent, notebookId, 'class');

    const add = (name: string) =>
      agent.post(`/api/notebooks/${notebookId}/graduates`).send({ fullName: name, institution: 'الجامعة الأردنية', major: 'طب', graduationYear: 2026 });
    expect((await add('خريج ثاني')).status).toBe(201);
    const third = await add('خريج ثالث');
    expect(third.status).toBe(403);
    expect(third.body.error.code).toBe('plan_limit_reached');
  });
});
