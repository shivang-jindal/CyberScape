import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  CATEGORIES,
  ENTITIES,
  analyticsSummarySchema,
  blastRadiusResultSchema,
  chatResponseSchema,
  chokepointReportSchema,
  drillReportSchema,
  entityDetailSchema,
  resilienceReportSchema,
  simulationResultSchema,
  topologyGraphSchema
} from '@cyberscape/shared';

import {
  analyticsSummary,
  blastRadius,
  chokepointReport,
  createRng,
  decodeShareLink,
  encodeShareLink,
  getEntityDetail,
  hashSeed,
  incidentDrillReport,
  listEntities,
  resilienceReport,
  respondToChat,
  riskScore,
  simulate,
  topologyGraph
} from '../src/domain/engine.js';

const target = ENTITIES[0];
const action = ACTIONS[0];
if (!target || !action) throw new Error('Catalogue fixtures are missing');

describe('deterministic primitives', () => {
  it('hashes inputs stably', () => {
    expect(hashSeed('cyber-scape')).toBe(hashSeed('cyber-scape'));
    expect(hashSeed('seed-a')).not.toBe(hashSeed('seed-b'));
  });

  it('produces repeatable random sequences in [0, 1)', () => {
    const first = createRng(7);
    const second = createRng(7);
    const values = [first(), first(), first()];
    expect(values).toEqual([second(), second(), second()]);
    for (const value of values) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('catalogue', () => {
  it('returns every entity with defaults', () => {
    const page = listEntities({ page: 1, pageSize: 100, sort: 'name' });
    expect(page.total).toBe(ENTITIES.length);
    expect(page.items).toHaveLength(ENTITIES.length);
    expect(page.pageCount).toBe(1);
  });

  it('filters by category and text', () => {
    const category = CATEGORIES[0];
    const filtered = listEntities({ category, page: 1, pageSize: 50, sort: 'name' });
    expect(filtered.total).toBeGreaterThan(0);
    expect(filtered.items.every((entity) => entity.category === category)).toBe(true);

    const search = listEntities({ q: target.name.split(' ')[0] ?? target.id, page: 1, pageSize: 50, sort: 'name' });
    expect(search.items.map((entity) => entity.id)).toContain(target.id);
  });

  it('paginates without losing entities', () => {
    const first = listEntities({ page: 1, pageSize: 5, sort: 'name' });
    const second = listEntities({ page: 2, pageSize: 5, sort: 'name' });
    expect(first.items).toHaveLength(5);
    expect(second.items).toHaveLength(5);
    expect(first.items.map((entity) => entity.id)).not.toEqual(second.items.map((entity) => entity.id));
    expect(second.page).toBe(2);
  });

  it('keeps risk scores in range', () => {
    for (const entity of ENTITIES) {
      const risk = riskScore(entity);
      expect(risk).toBeGreaterThanOrEqual(0);
      expect(risk).toBeLessThanOrEqual(100);
    }
  });
});

describe('entity detail', () => {
  it('returns twelve history points, a risk score, and related entities', () => {
    const detail = getEntityDetail(target.id);
    expect(entityDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail.history).toHaveLength(12);
    expect(detail.related).toHaveLength(3);
    expect(detail.related.every((entity) => entity.id !== target.id)).toBe(true);
  });

  it('throws a typed 404 for unknown ids', () => {
    expect(() => getEntityDetail('missing-asset')).toThrowError(/No asset/);
  });
});

describe('analytics', () => {
  it('accounts for every entity exactly once', () => {
    const summary = analyticsSummary();
    expect(analyticsSummarySchema.safeParse(summary).success).toBe(true);
    const statusTotal = Object.values(summary.byStatus).reduce((sum, count) => sum + count, 0);
    const categoryTotal = Object.values(summary.byCategory).reduce((sum, count) => sum + count, 0);
    expect(statusTotal).toBe(ENTITIES.length);
    expect(categoryTotal).toBe(ENTITIES.length);
    expect(summary.topRisks).toHaveLength(5);
  });
});

describe('simulation', () => {
  const request = {
    action: action.id,
    targetId: target.id,
    intensity: 0.8,
    horizonHours: 24
  };

  it('is deterministic and schema valid', () => {
    const first = simulate(request);
    const second = simulate(request);
    expect(simulationResultSchema.safeParse(first).success).toBe(true);
    expect(second.impactScore).toBe(first.impactScore);
    expect(second.timeline).toEqual(first.timeline);
    expect(first.recommendations.length).toBeGreaterThan(0);
    expect(first.timeline).toHaveLength(7);
  });

  it('bounds availability and load percentages', () => {
    const result = simulate({ ...request, intensity: 1, horizonHours: 72 });
    for (const point of result.timeline) {
      expect(point.availability).toBeGreaterThanOrEqual(0);
      expect(point.availability).toBeLessThanOrEqual(100);
      expect(point.load).toBeGreaterThanOrEqual(0);
      expect(point.load).toBeLessThanOrEqual(100);
      expect(point.risk).toBeGreaterThanOrEqual(0);
      expect(point.risk).toBeLessThanOrEqual(100);
    }
  });

  it('rejects unknown targets', () => {
    expect(() => simulate({ ...request, targetId: 'not-real' })).toThrowError(/No asset/);
  });
});

describe('share links', () => {
  it('round-trips a valid payload', () => {
    const token = encodeShareLink({ entityId: target.id, category: target.category });
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeShareLink(token)).toEqual({ entityId: target.id, category: target.category });
  });

  it('round-trips a simulation scenario', () => {
    const token = encodeShareLink({
      simulation: { action: action.id, targetId: target.id, intensity: 0.9, horizonHours: 48 }
    });
    expect(decodeShareLink(token).simulation).toEqual({
      action: action.id,
      targetId: target.id,
      intensity: 0.9,
      horizonHours: 48
    });
  });

  it('rejects invalid tokens', () => {
    expect(() => decodeShareLink('garbage')).toThrowError(/not valid/);
  });
});

describe('assistant', () => {
  it('focuses a named entity', () => {
    const reply = respondToChat({ message: `Tell me about ${target.name}`, model: 'cyberscape-1' });
    expect(chatResponseSchema.safeParse(reply).success).toBe(true);
    expect(reply.message).toContain(target.name);
    expect(reply.actions.some((actionItem) => actionItem.type === 'focus_entity')).toBe(true);
  });

  it('explains the deterministic seed', () => {
    const reply = respondToChat({ message: 'How does the seed work?', model: 'cyberscape-1' });
    expect(reply.message.toLowerCase()).toContain('seed');
  });

  it('answers risk questions with ranked entities', () => {
    const reply = respondToChat({ message: 'Which assets are most at risk?', model: 'cyberscape-1' });
    expect(reply.message).toContain('/100');
    expect(reply.actions[0]?.type).toBe('open_page');
  });

  it('falls back with a summary for unknown intents', () => {
    const reply = respondToChat({ message: 'hello', model: 'cyberscape-1' });
    expect(reply.message).toContain('CyberScape');
    expect(reply.conversationId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('dependency topology', () => {
  it('builds a connected, deterministic graph for the whole atlas', () => {
    const graph = topologyGraph();
    expect(topologyGraphSchema.safeParse(graph).success).toBe(true);
    expect(graph.nodes).toHaveLength(ENTITIES.length);
    expect(graph.edges.length).toBeGreaterThanOrEqual(ENTITIES.length);
    expect(graph.focusId).toBeNull();
    expect(topologyGraph()).toEqual(graph);

    // Every node is reachable: the ring guarantees a connected network.
    const adjacency = new Map<string, string[]>();
    for (const node of graph.nodes) adjacency.set(node.id, []);
    for (const edge of graph.edges) {
      adjacency.get(edge.source)?.push(edge.target);
      adjacency.get(edge.target)?.push(edge.source);
    }
    const seen = new Set([graph.nodes[0]!.id]);
    const queue = [graph.nodes[0]!.id];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const next of adjacency.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect(seen.size).toBe(ENTITIES.length);
  });

  it('narrows to a neighbourhood and rejects unknown focus assets', () => {
    const graph = topologyGraph(target.id, 1);
    expect(graph.focusId).toBe(target.id);
    expect(graph.nodes.map((node) => node.id)).toContain(target.id);
    expect(graph.nodes.length).toBeLessThanOrEqual(topologyGraph().nodes.length);
    expect(() => topologyGraph('missing-asset')).toThrowError(/No asset/);
  });
});

describe('blast radius', () => {
  const request = { assetId: target.id, intensity: 0.8, maxHops: 3 };

  it('is deterministic and schema valid', () => {
    const first = blastRadius(request);
    const second = blastRadius(request);
    expect(blastRadiusResultSchema.safeParse(first).success).toBe(true);
    expect(second.impacts).toEqual(first.impacts);
    expect(second.summary).toEqual(first.summary);
    expect(first.origin.id).toBe(target.id);
    expect(first.recommendations.length).toBeGreaterThan(0);
    expect(first.graph.focusId).toBe(target.id);
  });

  it('explains every impact with a path and bounded numbers', () => {
    const result = blastRadius(request);
    for (const impact of result.impacts) {
      expect(impact.path[0]).toBe(target.name);
      expect(impact.path[impact.path.length - 1]).toBe(impact.name);
      expect(impact.hop).toBeGreaterThanOrEqual(1);
      expect(impact.hop).toBeLessThanOrEqual(request.maxHops);
      expect(impact.trafficShare).toBeGreaterThanOrEqual(0);
      expect(impact.trafficShare).toBeLessThanOrEqual(100);
      expect(impact.reason.length).toBeGreaterThan(10);
    }
    for (const value of [
      result.summary.trafficAtRisk,
      result.summary.resilienceScore
    ]) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
    expect(result.summary.affectedAssets).toBe(result.impacts.length);
  });

  it('rejects unknown assets', () => {
    expect(() => blastRadius({ ...request, assetId: 'not-real' })).toThrowError(/No asset/);
  });
});

describe('resilience report', () => {
  it('scores every asset with a weakest component and a recommendation', () => {
    const report = resilienceReport();
    expect(resilienceReportSchema.safeParse(report).success).toBe(true);
    expect(report.items).toHaveLength(ENTITIES.length);
    expect(report.items.map((item) => item.id).sort()).toEqual(ENTITIES.map((entity) => entity.id).sort());
    expect(report.averageScore).toBeGreaterThanOrEqual(0);
    expect(report.averageScore).toBeLessThanOrEqual(100);
    expect(Object.values(report.byGrade).reduce((sum, count) => sum + count, 0)).toBe(ENTITIES.length);
    for (const item of report.items) {
      expect(item.components).toHaveLength(5);
      expect(item.recommendation.length).toBeGreaterThan(10);
      expect(['A', 'B', 'C', 'D', 'F']).toContain(item.grade);
      const weighted = item.components.reduce((sum, component) => sum + component.score * component.weight, 0);
      expect(item.score).toBeCloseTo(weighted, 0);
    }
    const scores = report.items.map((item) => item.score);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
  });
});

describe('incident drill report', () => {
  it('renders a Markdown drill with the blast radius and resilience sections', () => {
    const report = incidentDrillReport({ assetId: target.id, intensity: 0.9, maxHops: 3 });
    expect(drillReportSchema.safeParse(report).success).toBe(true);
    expect(report.assetId).toBe(target.id);
    expect(report.filename).toBe(`cyberscape-drill-${target.id}.md`);
    expect(report.markdown).toContain('# CyberScape incident drill report');
    expect(report.markdown).toContain('## Blast-radius summary');
    expect(report.markdown).toContain('## Impacted assets');
    expect(report.markdown).toContain('## Recommended actions');
    expect(report.markdown).toContain('## Provenance');
    expect(report.markdown).toContain(target.name);
  });
});

describe('chokepoint report', () => {
  it('ranks every asset by route disruption and is schema-valid', () => {
    const report = chokepointReport();
    expect(chokepointReportSchema.safeParse(report).success).toBe(true);
    expect(report.total).toBe(ENTITIES.length);
    expect(report.items).toHaveLength(ENTITIES.length);
    expect(report.worst).toBe(report.items[0]?.id);
    for (const item of report.items) {
      expect(item.extraHops).toBeGreaterThanOrEqual(0);
      expect(item.severedPairs).toBeGreaterThanOrEqual(0);
    }
    const ranked = report.items.map((item) => [item.severedPairs, item.extraHops]);
    expect(ranked).toEqual(
      [...ranked].sort((a, b) => (b[0] ?? 0) - (a[0] ?? 0) || (b[1] ?? 0) - (a[1] ?? 0))
    );
  });

  it('is deterministic and finds a real cut point', () => {
    const first = chokepointReport();
    expect(first).toEqual(chokepointReport());
    // The topology always contains at least one asset whose removal lengthens routes.
    expect(first.items[0]?.extraHops).toBeGreaterThan(0);
  });
});