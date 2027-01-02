import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { env } from '../../src/config/env.js';
import { db } from '../../src/db/client.js';
import { packages, users } from '../../src/db/schema/index.js';
import { createAuthedAgent } from '../helpers/client.js';
import { createNotebookForAgent } from '../helpers/notebooks.js';
import { ensureCatalogSeeded } from '../helpers/seed-catalog.js';

describe('free package', () => {
  const originalProvider = env.PAYMENT_PROVIDER;
  let originalPrice = 0;
  let basicId = '';

  beforeAll(async () => {
    await ensureCatalogSeeded();
    env.PAYMENT_PROVIDER = 'manual';
    const basic = await db.query.packages.findFirst({ where: eq(packages.slug, 'basic') });
    basicId = basic!.id;
    originalPrice = basic!.priceCents;
    await db.update(packages).set({ priceCents: 0 }).where(eq(packages.id, basicId));
  });

  afterAll(async () => {
    env.PAYMENT_PROVIDER = originalProvider;
    await db.update(packages).set({ priceCents: originalPrice }).where(eq(packages.id, basicId));
  });

  it('activates the notebook as soon as the order is placed, with no admin step', async () => {
    const { agent } = await createAuthedAgent();
    const { notebook } = await createNotebookForAgent(agent);

    const res = await agent.post('/api/orders').send({ notebookId: notebook.id, packageId: basicId });
    expect(res.status).toBe(201);
    expect(res.body.order.status).toBe('paid');
    expect(res.body.order.amountCents).toBe(0);

    const after = await agent.get(`/api/notebooks/${notebook.id}`);
    expect(after.body.notebook.status).toBe('active');
    expect(after.body.notebook.expiresAt).toBeTruthy();

    // Already live: picking the free package again is refused rather than
    // stacking free renewals or dropping a paid plan.
    const again = await agent.post('/api/orders').send({ notebookId: notebook.id, packageId: basicId });
    expect(again.status).toBe(409);
  });

  it('shows every notebook to the admin with its owner and where it stands', async () => {
    const owner = await createAuthedAgent();
    const { notebook: untouched } = await createNotebookForAgent(owner.agent);
    const { notebook: free } = await createNotebookForAgent(owner.agent);
    await owner.agent.post('/api/orders').send({ notebookId: free.id, packageId: basicId });

    const admin = await createAuthedAgent();
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.userId));
    await admin.agent.post('/api/auth/login').send({ email: admin.email, password: 'TestPass123' });

    const res = await admin.agent.get('/api/admin/notebooks').query({ pageSize: 100 });
    expect(res.status).toBe(200);
    const byId = new Map(res.body.items.map((n: { id: string }) => [n.id, n]));
    const a = byId.get(untouched.id) as any;
    const b = byId.get(free.id) as any;
    expect(a.owner.email).toBe(owner.email);
    expect(a.latestOrder).toBeNull();
    expect(a.messageCount).toBe(0);
    expect(b.latestOrder.status).toBe('paid');
    expect(b.paidPackageNameAr).toBeTruthy();
  });
});
