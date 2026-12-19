import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ACTIONS, ENTITIES } from '@cyberscape/shared';

import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { AuthService } from '../src/services/auth.service.js';
import { authStore } from '../src/store/authStore.js';

const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '4200',
  CORS_ORIGIN: 'http://localhost:5173'
} as NodeJS.ProcessEnv);
const logger = createLogger(config);
const app = createApp({ config, logger });

const first = ENTITIES[0];
if (!first) throw new Error('Catalogue fixture is missing');

// Saved studies are per-account data; the simulator itself is public.
let cookie: string;
beforeAll(async () => {
  const user = await authStore.upsertUser({ email: 'api-test@example.com', displayName: 'API Test' });
  const session = await new AuthService(authStore, 1).createSession(user.id);
  cookie = `cyberscape_session=${session.token}`;
});

/** Every request carries the test session; public routes simply ignore it. */
function authed() {
  return {
    get: (path: string) => request(app).get(path).set('Cookie', cookie),
    post: (path: string) => request(app).post(path).set('Cookie', cookie),
    patch: (path: string) => request(app).patch(path).set('Cookie', cookie),
    delete: (path: string) => request(app).delete(path).set('Cookie', cookie)
  };
}

describe('service metadata', () => {
  it('reports health and version', async () => {
    const health = await authed().get('/health').expect(200);
    expect(health.body.status).toBe('ok');

    const version = await authed().get('/api/v1/version').expect(200);
    expect(version.body).toMatchObject({ name: 'CyberScape', version: '1.0.0', apiVersion: 'v1' });
  });

  it('exposes capabilities driven by the shared catalogue', async () => {
    const response = await authed().get('/api/v1/capabilities').expect(200);
    expect(response.body.entityLabel).toBe('assets');
    expect(response.body.categories.length).toBeGreaterThan(3);
    expect(response.body.actions.length).toBe(6);
  });
});

describe('catalogue API', () => {
  it('lists the catalogue', async () => {
    const response = await authed().get('/api/v1/catalog').expect(200);
    expect(response.body.total).toBe(ENTITIES.length);
    expect(response.body.items[0]).toEqual(expect.objectContaining({ id: expect.any(String) }));
  });

  it('filters by category and query text', async () => {
    const category = encodeURIComponent(first.category);
    const response = await authed().get(`/api/v1/catalog?category=${category}&pageSize=50`).expect(200);
    expect(response.body.items.every((entity: { category: string }) => entity.category === first.category)).toBe(true);

    const search = await authed().get(`/api/v1/catalog?q=${encodeURIComponent(first.tags[0] ?? first.name)}`).expect(200);
    expect(search.body.total).toBeGreaterThan(0);
  });

  it('rejects an unknown category', async () => {
    const response = await authed().get('/api/v1/catalog?category=Moon').expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns a detail with history and related assets', async () => {
    const response = await authed().get(`/api/v1/catalog/${first.id}`).expect(200);
    expect(response.body.entity.name).toBe(first.name);
    expect(response.body.history).toHaveLength(12);
    expect(response.body.related).toHaveLength(3);
  });

  it('returns a typed 404 for an unknown id', async () => {
    const response = await authed().get('/api/v1/catalog/nope').expect(404);
    expect(response.body.error.code).toBe('ENTITY_NOT_FOUND');
  });

  it('reports analytics', async () => {
    const response = await authed().get('/api/v1/analytics/summary').expect(200);
    expect(response.body.total).toBe(ENTITIES.length);
    expect(response.body.topRisks).toHaveLength(5);
  });

  it('ranks topology chokepoints', async () => {
    const response = await authed().get('/api/v1/analytics/chokepoints').expect(200);
    expect(response.body.items).toHaveLength(ENTITIES.length);
    expect(response.body.worst).toBe(response.body.items[0].id);
    expect(response.body.items[0].extraHops).toBeGreaterThan(0);
  });
});

describe('simulation API', () => {
  const body = {
    action: ACTIONS[1]?.id ?? ACTIONS[0]?.id ?? 'cable_cut',
    targetId: first.id,
    intensity: 0.7,
    horizonHours: 24
  };

  it('creates a deterministic simulation', async () => {
    const firstRun = await authed().post('/api/v1/simulate').send(body).expect(201);
    const secondRun = await authed().post('/api/v1/simulate').send(body).expect(201);
    expect(firstRun.body.timeline).toEqual(secondRun.body.timeline);
    expect(firstRun.body.impactScore).toBeGreaterThan(0);
    expect(firstRun.body.recommendations.length).toBeGreaterThan(0);
  });

  it('rejects an unknown action', async () => {
    const response = await authed()
      .post('/api/v1/simulate')
      .send({ ...body, action: 'supernova' })
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects an out-of-range intensity', async () => {
    const response = await authed().post('/api/v1/simulate').send({ ...body, intensity: 3 }).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('persists a seeded study and its simulation report', async () => {
    const created = await authed().post('/api/v1/workspaces')
      .send({ name: 'Repeatable study', seed: 'study-seed-42', notes: 'Keep assumptions with the result.' }).expect(201);
    const projectId = created.body.project.id as string;
    const saved = await authed().post(`/api/v1/workspaces/${projectId}/runs`)
      .send({ ...body, seed: 'study-seed-42' }).expect(201);
    expect(saved.body.project.runs).toHaveLength(1);
    expect(saved.body.result.seed).toBe('study-seed-42');
    const listed = await authed().get('/api/v1/workspaces').expect(200);
    expect(listed.body.projects.find((item: { id: string }) => item.id === projectId).runs[0].result.seed).toBe('study-seed-42');
    await authed().delete(`/api/v1/workspaces/${projectId}`).expect(204);
  });
});

describe('study workspace API', () => {
  it('updates a study, exposes it, and removes a saved run', async () => {
    const created = await authed()
      .post('/api/v1/workspaces')
      .send({ name: 'Lifecycle study', seed: 'seed-lifecycle', notes: 'initial assumption' })
      .expect(201);
    const id = created.body.project.id as string;

    const fetched = await authed().get(`/api/v1/workspaces/${id}`).expect(200);
    expect(fetched.body.project.name).toBe('Lifecycle study');

    const renamed = await authed().patch(`/api/v1/workspaces/${id}`).send({ name: 'Updated study' }).expect(200);
    expect(renamed.body.project).toMatchObject({ name: 'Updated study', seed: 'seed-lifecycle', notes: 'initial assumption' });

    const annotated = await authed().patch(`/api/v1/workspaces/${id}`).send({ notes: 'revised assumption' }).expect(200);
    expect(annotated.body.project).toMatchObject({ name: 'Updated study', notes: 'revised assumption' });

    await authed().patch(`/api/v1/workspaces/${id}`).send({}).expect(400);

    const saved = await authed()
      .post(`/api/v1/workspaces/${id}/runs`)
      .send({ action: 'cable_cut', targetId: first.id, intensity: 0.5, horizonHours: 12 })
      .expect(201);
    const runId = saved.body.project.runs[0].id as string;

    const removed = await authed().delete(`/api/v1/workspaces/${id}/runs/${runId}`).expect(200);
    expect(removed.body.project.runs).toHaveLength(0);

    await authed().get('/api/v1/workspaces/missing-project').expect(404);
    await authed().delete(`/api/v1/workspaces/${id}`).expect(204);
  });

  it('renders a portable Markdown study report', async () => {
    const created = await authed()
      .post('/api/v1/workspaces')
      .send({ name: 'Report study', seed: 'seed-report', notes: 'Validate the report.' })
      .expect(201);
    const id = created.body.project.id as string;

    await authed()
      .post(`/api/v1/workspaces/${id}/runs`)
      .send({ action: 'cable_cut', targetId: first.id, seed: 'seed-report', intensity: 0.7, horizonHours: 24 })
      .expect(201);

    const report = await authed().get(`/api/v1/workspaces/${id}/report`).expect(200);
    expect(report.body.filename).toBe('report-study-study-report.md');
    expect(report.body.markdown).toContain('# Study report: Report study');
    expect(report.body.markdown).toContain('Validate the report.');
    expect(report.body.markdown).toContain('Cable cut');
    expect(report.body.markdown).toContain('| Hour | Availability | Load | Risk |');

    await authed().delete(`/api/v1/workspaces/${id}`).expect(204);
  });
});

describe('assistant API', () => {
  it('answers with actions', async () => {
    const response = await authed()
      .post('/api/v1/ai/chat')
      .send({ message: `Tell me about ${first.name}` })
      .expect(200);
    expect(response.body.message).toContain(first.name);
    expect(response.body.actions.length).toBeGreaterThan(0);
  });

  it('requires a non-empty message', async () => {
    const response = await authed().post('/api/v1/ai/chat').send({ message: '   ' }).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('share links', () => {
  it('creates and decodes a share link', async () => {
    const created = await authed()
      .post('/api/v1/share-links')
      .send({ entityId: first.id, category: first.category })
      .expect(201);
    expect(created.body.token).toBeTruthy();

    const decoded = await authed().get(`/api/v1/share-links/${created.body.token}`).expect(200);
    expect(decoded.body.payload).toMatchObject({ entityId: first.id });
  });

  it('rejects an invalid token', async () => {
    const response = await authed().get('/api/v1/share-links/not-a-token').expect(400);
    expect(response.body.error.code).toBe('INVALID_SHARE_LINK');
  });

  it('round-trips a simulation scenario', async () => {
    const created = await authed()
      .post('/api/v1/share-links')
      .send({ simulation: { action: 'ddos', targetId: first.id, intensity: 0.8, horizonHours: 36 } })
      .expect(201);

    const decoded = await authed().get(`/api/v1/share-links/${created.body.token}`).expect(200);
    expect(decoded.body.payload.simulation).toEqual({
      action: 'ddos',
      targetId: first.id,
      intensity: 0.8,
      horizonHours: 36
    });
  });
});

describe('unknown routes', () => {
  it('returns a structured 404', async () => {
    const response = await authed().get('/api/v1/nope').expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('topology, blast radius and resilience API', () => {
  it('serves the dependency graph and a focused neighbourhood', async () => {
    const graph = await authed().get('/api/v1/topology/graph').expect(200);
    expect(graph.body.nodes).toHaveLength(ENTITIES.length);
    expect(graph.body.edges.length).toBeGreaterThan(0);

    const focused = await authed().get(`/api/v1/topology/graph?focusId=${first.id}&hops=1`).expect(200);
    expect(focused.body.focusId).toBe(first.id);
    expect(focused.body.nodes.map((node: { id: string }) => node.id)).toContain(first.id);

    const invalid = await authed().get('/api/v1/topology/graph?focusId=nope').expect(404);
    expect(invalid.body.error.code).toBe('ENTITY_NOT_FOUND');
    await authed().get('/api/v1/topology/graph?hops=9').expect(400);
  });

  it('analyses what breaks when an asset fails', async () => {
    const response = await authed()
      .post('/api/v1/topology/blast-radius')
      .send({ assetId: first.id, intensity: 0.7, maxHops: 3 })
      .expect(201);
    expect(response.body.origin.id).toBe(first.id);
    expect(response.body.summary.affectedAssets).toBe(response.body.impacts.length);
    expect(response.body.recommendations.length).toBeGreaterThan(0);

    const invalid = await authed()
      .post('/api/v1/topology/blast-radius')
      .send({ assetId: first.id, intensity: 3 })
      .expect(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    await authed().post('/api/v1/topology/blast-radius').send({ assetId: 'nope' }).expect(404);
  });

  it('scores resilience across the atlas', async () => {
    const response = await authed().get('/api/v1/analytics/resilience').expect(200);
    expect(response.body.items).toHaveLength(ENTITIES.length);
    expect(Object.keys(response.body.byGrade).sort()).toEqual(['A', 'B', 'C', 'D', 'F']);
    expect(response.body.items[0].recommendation).toEqual(expect.any(String));
  });

  it('exports an incident drill report', async () => {
    const response = await authed()
      .post('/api/v1/topology/blast-radius/report')
      .send({ assetId: first.id, intensity: 0.5, maxHops: 2 })
      .expect(201);
    expect(response.body.filename).toBe(`cyberscape-drill-${first.id}.md`);
    expect(response.body.markdown).toContain('# CyberScape incident drill report');
    expect(response.body.markdown).toContain('## Blast-radius summary');
  });
});