/**
 * CyberScape infrastructure engine.
 *
 * Pure, deterministic functions power every endpoint. An asset is a function of
 * its seed: the same seed and coordinates always produce the same topology,
 * capacity plan, peering graph, and failure envelope. That property makes the
 * atlas reproducible and the whole system testable without a database.
 */

import { randomUUID } from 'node:crypto';

import {
  ACTIONS,
  CATEGORIES,
  ENTITIES,
  METRICS,
  PRODUCT,
  REGIONS,
  STATUSES,
  STATUS_RISK,
  analyticsSummarySchema,
  blastRadiusResultSchema,
  chatResponseSchema,
  chokepointReportSchema,
  drillReportSchema,
  entityDetailSchema,
  resilienceReportSchema,
  shareLinkSchema,
  simulationResultSchema,
  topologyGraphSchema,
  type AnalyticsSummary,
  type BlastRadiusImpact,
  type BlastRadiusRequest,
  type BlastRadiusResult,
  type CatalogEntity,
  type CatalogQuery,
  type ChatRequest,
  type ChatResponse,
  type ChokepointReport,
  type DrillReport,
  type EntityDetail,
  type ResilienceEntry,
  type ResilienceReport,
  type ShareLink,
  type SimulationRequest,
  type SimulationResult,
  type TopologyEdge,
  type TopologyGraph,
  type TopologyNode
} from '@cyberscape/shared';

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = 'REQUEST_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** FNV-1a hash, used to derive a stable seed from any request. */
export function hashSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32 PRNG — tiny, fast, deterministic. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

function findEntity(id: string): CatalogEntity | undefined {
  return ENTITIES.find((entity) => entity.id === id);
}

/** Deterministic risk score: status sets the baseline, the seed adds spread. */
export function riskScore(entity: CatalogEntity): number {
  const base = STATUS_RISK[entity.status] ?? 18;
  return round(clamp(base + (hashSeed(entity.id) % 100) / 5 - 10), 1);
}

export interface CatalogPage {
  items: CatalogEntity[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export function listEntities(query: CatalogQuery): CatalogPage {
  const search = query.q?.toLowerCase();
  const filtered = ENTITIES.filter((entity) => {
    if (query.category && entity.category !== query.category) return false;
    if (query.region && entity.region !== query.region) return false;
    if (query.status && entity.status !== query.status) return false;
    if (search) {
      const haystack = [entity.name, entity.summary, entity.category, entity.region, ...entity.tags]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  if (query.sort === 'risk') {
    filtered.sort((a, b) => riskScore(b) - riskScore(a) || a.name.localeCompare(b.name));
  } else {
    filtered.sort((a, b) => a.name.localeCompare(b.name));
  }

  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, pageCount);
  const start = (page - 1) * query.pageSize;

  return {
    items: filtered.slice(start, start + query.pageSize),
    total,
    page,
    pageSize: query.pageSize,
    pageCount
  };
}

export function getEntityDetail(id: string): EntityDetail {
  const entity = findEntity(id);
  if (!entity) {
    throw new ApiError(`No ${PRODUCT.entitySingular} matches "${id}"`, 404, 'ENTITY_NOT_FOUND');
  }

  const tracked = METRICS[1] ?? METRICS[0];
  const metricKey = tracked?.key ?? 'habitability';
  const base = entity.metrics[metricKey] ?? 50;
  const rng = createRng(hashSeed(`${entity.id}:history`));

  const history = Array.from({ length: 12 }, (_, index) => ({
    period: `T-${11 - index}`,
    value: round(clamp(base + Math.sin(index / 2) * 6 + (rng() - 0.5) * 8), 1)
  }));

  const sameCategory = ENTITIES.filter((candidate) => candidate.id !== entity.id && candidate.category === entity.category);
  const rest = ENTITIES.filter((candidate) => candidate.id !== entity.id && candidate.category !== entity.category);
  const related = [...sameCategory, ...rest].slice(0, 3);

  return entityDetailSchema.parse({
    entity,
    riskScore: riskScore(entity),
    history,
    related
  });
}

export function analyticsSummary(): AnalyticsSummary {
  const byStatus: Record<string, number> = Object.fromEntries(STATUSES.map((status) => [status, 0]));
  const byCategory: Record<string, number> = Object.fromEntries(CATEGORIES.map((category) => [category, 0]));
  let riskTotal = 0;

  for (const entity of ENTITIES) {
    byStatus[entity.status] = (byStatus[entity.status] ?? 0) + 1;
    byCategory[entity.category] = (byCategory[entity.category] ?? 0) + 1;
    riskTotal += riskScore(entity);
  }

  const topRisks = [...ENTITIES]
    .map((entity) => ({
      id: entity.id,
      name: entity.name,
      category: entity.category,
      risk: riskScore(entity)
    }))
    .sort((a, b) => b.risk - a.risk)
    .slice(0, 5);

  return analyticsSummarySchema.parse({
    total: ENTITIES.length,
    byStatus,
    byCategory,
    averageRisk: round(riskTotal / Math.max(1, ENTITIES.length)),
    topRisks
  });
}

/* -------------------------------------------------------------------------- */
/* Deterministic topology                                                     */
/* -------------------------------------------------------------------------- */

interface Topology {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  adjacency: Map<string, Array<{ edge: TopologyEdge; other: string }>>;
}

function pairKey(a: string, b: string): string {
  return [a, b].sort().join('~');
}

function relationFor(a: CatalogEntity, b: CatalogEntity): TopologyEdge['relation'] {
  const categories = new Set([a.category, b.category]);
  if (categories.has('Exchange')) return 'peering';
  if (categories.has('Data Centre')) return 'power';
  if (categories.has('Subsea') && categories.has('Access')) return 'landing';
  if (categories.has('Transit') || categories.has('Backbone')) return 'transit';
  return 'backhaul';
}

let cachedTopology: Topology | null = null;

/**
 * A connected physical topology derived only from the catalogue and each
 * asset's seed: a ring guarantees reachability, then seeded mesh links add the
 * peering, power and landing relationships that create real redundancy and
 * real single points of failure.
 */
function topology(): Topology {
  if (cachedTopology) return cachedTopology;

  const nodes: TopologyNode[] = ENTITIES.map((entity) => ({
    id: entity.id,
    name: entity.name,
    category: entity.category,
    region: entity.region,
    status: entity.status,
    risk: riskScore(entity)
  }));

  const edges: TopologyEdge[] = [];
  const seen = new Set<string>();

  const addEdge = (
    a: CatalogEntity,
    b: CatalogEntity,
    relation: TopologyEdge['relation'],
    rng: () => number
  ) => {
    if (a.id === b.id) return;
    const key = pairKey(a.id, b.id);
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({
      id: `link-${String(edges.length + 1).padStart(2, '0')}`,
      source: a.id,
      target: b.id,
      relation,
      capacityGbps: Math.round(20 + rng() * 180),
      latencyMs: Math.round((1 + rng() * 24) * 10) / 10,
      redundancy: rng() > 0.62 ? 'protected' : rng() > 0.45 ? 'dual' : 'single'
    });
  };

  for (let index = 0; index < ENTITIES.length; index += 1) {
    const a = ENTITIES[index];
    const b = ENTITIES[(index + 1) % ENTITIES.length];
    if (!a || !b) continue;
    addEdge(a, b, 'backhaul', createRng(hashSeed(`${a.id}:${b.id}:ring`)));
  }

  for (const entity of ENTITIES) {
    const rng = createRng(hashSeed(`${entity.id}:mesh`));
    const partner = ENTITIES[Math.floor(rng() * ENTITIES.length)];
    if (partner) addEdge(entity, partner, relationFor(entity, partner), rng);
  }

  const adjacency = new Map<string, Array<{ edge: TopologyEdge; other: string }>>();
  for (const node of nodes) adjacency.set(node.id, []);
  for (const edge of edges) {
    adjacency.get(edge.source)?.push({ edge, other: edge.target });
    adjacency.get(edge.target)?.push({ edge, other: edge.source });
  }

  cachedTopology = { nodes, edges, adjacency };
  return cachedTopology;
}

function nodeOf(entity: CatalogEntity): TopologyNode {
  return {
    id: entity.id,
    name: entity.name,
    category: entity.category,
    region: entity.region,
    status: entity.status,
    risk: riskScore(entity)
  };
}

/** Shortest-path distances and parents from one source, optionally without a node. */
function bfs(
  source: string,
  removed?: string
): { distance: Map<string, number>; parent: Map<string, string> } {
  const { adjacency } = topology();
  const distance = new Map<string, number>([[source, 0]]);
  const parent = new Map<string, string>();
  const queue = [source];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    const next = distance.get(current) ?? 0;
    for (const { other } of adjacency.get(current) ?? []) {
      if (other === removed || distance.has(other)) continue;
      distance.set(other, next + 1);
      parent.set(other, current);
      queue.push(other);
    }
  }
  return { distance, parent };
}

/** Multi-source BFS: distance in the graph with `removed` gone, starting from its neighbours. */
function detourDistances(origin: string, removed: string): Map<string, number> {
  const { adjacency } = topology();
  const distance = new Map<string, number>();
  const queue: string[] = [];
  for (const { other } of adjacency.get(origin) ?? []) {
    if (other === removed || distance.has(other)) continue;
    distance.set(other, 1);
    queue.push(other);
  }
  while (queue.length > 0) {
    const current = queue.shift() as string;
    const next = distance.get(current) ?? 0;
    for (const { other } of adjacency.get(current) ?? []) {
      if (other === removed || distance.has(other)) continue;
      distance.set(other, next + 1);
      queue.push(other);
    }
  }
  return distance;
}

/** Whether a node still reaches the largest remaining component after a removal. */
function coreMembership(removed: string): Set<string> {
  const { adjacency } = topology();
  const traffic = new Map(ENTITIES.map((entity) => [entity.id, entity.metrics.trafficTbps ?? 0]));
  const visited = new Set<string>();
  let best: string[] = [];
  let bestTraffic = -1;

  for (const entity of ENTITIES) {
    if (entity.id === removed || visited.has(entity.id)) continue;
    const component: string[] = [];
    const queue = [entity.id];
    visited.add(entity.id);
    while (queue.length > 0) {
      const current = queue.shift() as string;
      component.push(current);
      for (const { other } of adjacency.get(current) ?? []) {
        if (other === removed || visited.has(other)) continue;
        visited.add(other);
        queue.push(other);
      }
    }
    const componentTraffic = component.reduce((sum, id) => sum + (traffic.get(id) ?? 0), 0);
    if (
      component.length > best.length ||
      (component.length === best.length && componentTraffic > bestTraffic)
    ) {
      best = component;
      bestTraffic = componentTraffic;
    }
  }
  return new Set(best);
}

function pathNames(parent: Map<string, string>, origin: string, target: string): string[] {
  const path = [target];
  let cursor = target;
  while (cursor !== origin) {
    const previous = parent.get(cursor);
    if (!previous) break;
    path.unshift(previous);
    cursor = previous;
  }
  return path.map((id) => ENTITIES.find((entity) => entity.id === id)?.name ?? id);
}

/** Whole topology, or the neighbourhood around one asset within N hops. */
export function topologyGraph(focusId?: string, hops = 2): TopologyGraph {
  const { nodes, edges, adjacency } = topology();
  let allowed: Set<string> | null = null;

  if (focusId) {
    if (!findEntity(focusId)) {
      throw new ApiError(`No ${PRODUCT.entitySingular} matches "${focusId}"`, 404, 'ENTITY_NOT_FOUND');
    }
    allowed = new Set([focusId]);
    let frontier = [focusId];
    for (let step = 0; step < hops; step += 1) {
      const next: string[] = [];
      for (const current of frontier) {
        for (const { other } of adjacency.get(current) ?? []) {
          if (allowed.has(other)) continue;
          allowed.add(other);
          next.push(other);
        }
      }
      frontier = next;
    }
  }

  const visibleNodes = allowed ? nodes.filter((node) => allowed?.has(node.id)) : nodes;
  const visibleEdges = allowed
    ? edges.filter((edge) => allowed?.has(edge.source) && allowed?.has(edge.target))
    : edges;

  return topologyGraphSchema.parse({
    nodes: visibleNodes,
    edges: visibleEdges,
    focusId: focusId ?? null,
    summary: {
      nodes: visibleNodes.length,
      edges: visibleEdges.length,
      protectedEdges: visibleEdges.filter((edge) => edge.redundancy === 'protected').length,
      singleHomedEdges: visibleEdges.filter((edge) => edge.redundancy === 'single').length
    }
  });
}

const SEVERITY_RANK: Record<BlastRadiusImpact['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3
};

const SEVERITY_TRAFFIC_WEIGHT: Record<BlastRadiusImpact['severity'], number> = {
  critical: 1,
  high: 0.8,
  medium: 0.55,
  low: 0.3
};

/**
 * "What breaks if this asset fails": remove the asset from the topology, then
 * measure what each remaining node loses. A node with no path left is
 * critical; a node whose shortest path grows takes a severity from the extra
 * hops. Every impact carries the path that used to serve it, so the finding is
 * inspectable rather than a score.
 */
export function blastRadius(request: BlastRadiusRequest): BlastRadiusResult {
  const originEntity = findEntity(request.assetId);
  if (!originEntity) {
    throw new ApiError(`No ${PRODUCT.entitySingular} matches "${request.assetId}"`, 404, 'ENTITY_NOT_FOUND');
  }

  const { nodes, edges, adjacency } = topology();
  const origin = nodeOf(originEntity);
  const before = bfs(originEntity.id);
  const after = detourDistances(originEntity.id, originEntity.id);
  const core = coreMembership(originEntity.id);
  const totalTraffic = ENTITIES.reduce((sum, entity) => sum + (entity.metrics.trafficTbps ?? 0), 0);
  const incident = adjacency.get(originEntity.id) ?? [];
  const singleHomed = incident.filter(({ edge }) => edge.redundancy === 'single').length;

  const impacts: BlastRadiusImpact[] = [];
  for (const entity of ENTITIES) {
    if (entity.id === originEntity.id) continue;
    const hop = before.distance.get(entity.id);
    if (hop === undefined || hop > request.maxHops) continue;

    const previousHops = hop;
    const nextHops = after.get(entity.id);
    const isDirectNeighbour = previousHops === 1;

    if (nextHops === undefined || !core.has(entity.id)) {
      impacts.push({
        id: entity.id,
        name: entity.name,
        category: entity.category,
        region: entity.region,
        hop,
        severity: 'critical',
        path: pathNames(before.parent, originEntity.id, entity.id),
        trafficShare: round(((entity.metrics.trafficTbps ?? 0) / Math.max(1, totalTraffic)) * 100, 1),
        reason: `No path to the main network remains when ${originEntity.name} fails.`
      });
      continue;
    }

    const increase = nextHops - previousHops;
    if (increase <= 0 && !isDirectNeighbour) continue;

    const severity: BlastRadiusImpact['severity'] =
      increase >= 4 ? 'high' : increase >= 2 ? 'medium' : 'low';
    impacts.push({
      id: entity.id,
      name: entity.name,
      category: entity.category,
      region: entity.region,
      hop,
      severity,
      path: pathNames(before.parent, originEntity.id, entity.id),
      trafficShare: round(
        ((entity.metrics.trafficTbps ?? 0) / Math.max(1, totalTraffic)) * 100 * SEVERITY_TRAFFIC_WEIGHT[severity],
        1
      ),
      reason:
        increase <= 0
          ? `The direct link is lost, but an equal-length alternate path remains (${previousHops} hop${previousHops === 1 ? '' : 's'}).`
          : `Shortest path grows from ${previousHops} to ${nextHops} hops around ${originEntity.name}.`
    });
  }

  impacts.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.hop - b.hop || a.name.localeCompare(b.name)
  );

  const criticalAssets = impacts.filter(
    (impact) => impact.severity === 'critical' || ENTITIES.find((entity) => entity.id === impact.id)?.status === 'critical'
  ).length;
  const isolatedAssets = impacts.filter((impact) => impact.severity === 'critical').length;
  const trafficAtRisk = round(
    clamp(
      impacts.reduce((sum, impact) => sum + impact.trafficShare, 0) * (0.5 + request.intensity * 0.5),
      0,
      100
    ),
    1
  );
  const severityMass = impacts.reduce(
    (sum, impact) =>
      sum +
      (impact.severity === 'critical' ? 22 : impact.severity === 'high' ? 12 : impact.severity === 'medium' ? 6 : 2),
    0
  );
  const resilienceScore = round(clamp(100 - severityMass * (0.6 + request.intensity * 0.4)), 1);
  const reach = impacts.reduce((max, impact) => Math.max(max, impact.hop), 0);

  const recommendations: string[] = [];
  if (isolatedAssets > 0) {
    const names = impacts.filter((impact) => impact.severity === 'critical').slice(0, 3).map((impact) => impact.name);
    recommendations.push(
      `Restore an alternate path to ${isolatedAssets} isolated asset${isolatedAssets === 1 ? '' : 's'} (${names.join(', ')}): they lose all connectivity to the core when ${originEntity.name} fails.`
    );
  }
  if (singleHomed > 0) {
    recommendations.push(
      `Diversify ${originEntity.name}'s links: ${singleHomed} of ${incident.length} spans are single-homed, so one cut removes them.`
    );
  }
  const worstIncrease = impacts.reduce((max, impact) => {
    const match = /from (\d+) to (\d+) hops/.exec(impact.reason);
    return match ? Math.max(max, Number(match[2]) - Number(match[1])) : max;
  }, 0);
  if (worstIncrease >= 2) {
    recommendations.push(
      `Reduce shared dependency depth: the longest detour adds ${worstIncrease} hops. Add a cross-connect between the affected branches instead of routing everything through one hub.`
    );
  }
  if (criticalAssets > 0) {
    recommendations.push(
      `Prioritise failover testing for the ${criticalAssets} critical-status asset${criticalAssets === 1 ? '' : 's'} in the blast radius before the next drill.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      `The topology absorbs this failure at ${Math.round(request.intensity * 100)}% intensity. Keep the protection ring under test so the alternate paths stay real.`
    );
  }

  return blastRadiusResultSchema.parse({
    origin,
    intensity: request.intensity,
    maxHops: request.maxHops,
    impacts,
    graph: topologyGraphSchema.parse({
      nodes,
      edges,
      focusId: originEntity.id,
      summary: {
        nodes: nodes.length,
        edges: edges.length,
        protectedEdges: edges.filter((edge) => edge.redundancy === 'protected').length,
        singleHomedEdges: edges.filter((edge) => edge.redundancy === 'single').length
      }
    }),
    summary: {
      affectedAssets: impacts.length,
      criticalAssets,
      isolatedAssets,
      reach,
      trafficAtRisk,
      resilienceScore
    },
    recommendations: recommendations.slice(0, 4)
  });
}

/* -------------------------------------------------------------------------- */
/* Resilience scoring                                                         */
/* -------------------------------------------------------------------------- */

const RESILIENCE_RECOMMENDATIONS: Record<string, string> = {
  declared: 'Re-run the failure model for this asset and validate its declared resilience against a live drill.',
  redundancy: 'Add a diverse link: the asset depends on too few neighbours to survive one of them failing.',
  diversity: 'Convert single-homed spans to protected pairs along the shortest path.',
  exposure: 'Reduce the externally reachable surface or add filtering in front of the asset.',
  capacity: 'Shift demand or add capacity before utilisation erodes failover headroom.'
};

function resilienceEntryFor(entity: CatalogEntity): ResilienceEntry {
  const { adjacency } = topology();
  const incident = adjacency.get(entity.id) ?? [];
  const degree = incident.length;
  const protectedShare =
    degree === 0 ? 0 : incident.filter(({ edge }) => edge.redundancy === 'protected').length / degree;
  const singleHomed = incident.filter(({ edge }) => edge.redundancy === 'single').length;
  const declared = entity.metrics.resilience ?? 50;
  const exposure = entity.metrics.exposure ?? 50;
  const utilization = entity.metrics.utilization ?? 50;

  const components = [
    {
      key: 'declared',
      label: 'Modelled resilience',
      score: round(clamp(declared)),
      weight: 0.35,
      detail: `The asset's own resilience metric is ${round(declared)}%.`
    },
    {
      key: 'redundancy',
      label: 'Topology redundancy',
      score: round(clamp((degree - 1) * 25)),
      weight: 0.25,
      detail: `${degree} physical link${degree === 1 ? '' : 's'}; ${singleHomed} single-homed.`
    },
    {
      key: 'diversity',
      label: 'Path diversity',
      score: round(clamp(protectedShare * 100)),
      weight: 0.2,
      detail: `${Math.round(protectedShare * 100)}% of incident links are protected.`
    },
    {
      key: 'exposure',
      label: 'Exposure headroom',
      score: round(clamp(100 - exposure)),
      weight: 0.1,
      detail: `Exposure index ${round(exposure)}/100.`
    },
    {
      key: 'capacity',
      label: 'Capacity headroom',
      score: round(clamp(100 - utilization)),
      weight: 0.1,
      detail: `Utilisation ${round(utilization)}% leaves ${round(100 - utilization)}% headroom.`
    }
  ];

  const score = round(components.reduce((sum, component) => sum + component.score * component.weight, 0));
  const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F';
  const weakest = [...components].sort((a, b) => a.score - b.score || a.key.localeCompare(b.key))[0];

  return {
    id: entity.id,
    name: entity.name,
    category: entity.category,
    region: entity.region,
    status: entity.status,
    score,
    grade,
    components,
    recommendation: RESILIENCE_RECOMMENDATIONS[weakest?.key ?? 'declared'] ?? RESILIENCE_RECOMMENDATIONS.declared!
  };
}

/** Per-asset resilience scores with their weakest component, ranked weakest first. */
export function resilienceReport(): ResilienceReport {
  const items = ENTITIES.map(resilienceEntryFor).sort(
    (a, b) => a.score - b.score || a.name.localeCompare(b.name)
  );
  const byGrade: Record<string, number> = Object.fromEntries(['A', 'B', 'C', 'D', 'F'].map((grade) => [grade, 0]));
  for (const item of items) byGrade[item.grade] = (byGrade[item.grade] ?? 0) + 1;

  return resilienceReportSchema.parse({
    averageScore: round(items.reduce((sum, item) => sum + item.score, 0) / Math.max(1, items.length)),
    byGrade,
    items
  });
}

/* -------------------------------------------------------------------------- */
/* Incident drill report                                                      */
/* -------------------------------------------------------------------------- */

/** A printable Markdown drill report for one blast-radius analysis. */
/** Pairwise shortest-path distances, optionally with one node removed. */
function allPairsDistances(removed?: string): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>();
  for (const entity of ENTITIES) {
    if (entity.id === removed) continue;
    result.set(entity.id, bfs(entity.id, removed).distance);
  }
  return result;
}

/**
 * Which assets are chokepoints in the whole topology: remove one asset and
 * measure how much longer every remaining route becomes (or whether it
 * disappears). A high extra-hop count means many routes detour through it.
 */
export function chokepointReport(): ChokepointReport {
  const baseline = allPairsDistances();
  const ids = ENTITIES.map((entity) => entity.id);

  const items = ENTITIES.map((entity) => {
    const without = allPairsDistances(entity.id);
    let extraHops = 0;
    let severedPairs = 0;
    for (let i = 0; i < ids.length; i += 1) {
      const source = ids[i];
      if (!source || source === entity.id) continue;
      for (let j = i + 1; j < ids.length; j += 1) {
        const target = ids[j];
        if (!target || target === entity.id) continue;
        const before = baseline.get(source)?.get(target);
        if (before === undefined) continue;
        const after = without.get(source)?.get(target);
        if (after === undefined) severedPairs += 1;
        else extraHops += after - before;
      }
    }
    return {
      id: entity.id,
      name: entity.name,
      category: entity.category,
      region: entity.region,
      status: entity.status,
      risk: riskScore(entity),
      extraHops,
      severedPairs
    };
  }).sort(
    (a, b) =>
      b.severedPairs - a.severedPairs ||
      b.extraHops - a.extraHops ||
      a.name.localeCompare(b.name)
  );

  return chokepointReportSchema.parse({
    total: items.length,
    worst: items[0]?.id ?? null,
    averageExtraHops: round(items.reduce((sum, item) => sum + item.extraHops, 0) / Math.max(1, items.length)),
    items
  });
}

export function incidentDrillReport(request: BlastRadiusRequest): DrillReport {
  const analysis = blastRadius(request);
  const resilience = resilienceEntryFor(
    ENTITIES.find((entity) => entity.id === request.assetId) ?? ENTITIES[0]!
  );
  const generatedAt = new Date().toISOString();
  const severityCounts = analysis.impacts.reduce<Record<string, number>>((counts, impact) => {
    counts[impact.severity] = (counts[impact.severity] ?? 0) + 1;
    return counts;
  }, {});

  const impactRows =
    analysis.impacts.length === 0
      ? ['| No asset loses connectivity within the modelled reach. | | | | | |']
      : analysis.impacts.map(
          (impact) =>
            `| ${impact.name} | ${impact.hop} | ${impact.severity} | ${impact.trafficShare}% | ${impact.path.join(' → ')} | ${impact.reason} |`
        );

  const componentRows = resilience.components.map(
    (component) => `| ${component.label} | ${component.score}/100 | ${Math.round(component.weight * 100)}% | ${component.detail} |`
  );

  const markdown = [
    `# CyberScape incident drill report — ${analysis.origin.name}`,
    '',
    `> Generated ${generatedAt}. Intensity ${Math.round(request.intensity * 100)}%, modelled reach ${request.maxHops} hop${request.maxHops === 1 ? '' : 's'}.`,
    '> Topology, impacts and scores are deterministic illustrative models of the bundled atlas, not live Internet telemetry. Validate against operator data before acting.',
    '',
    '## Failed asset',
    '',
    `- **Asset:** ${analysis.origin.name} (${analysis.origin.category}, ${analysis.origin.region})`,
    `- **Status:** ${analysis.origin.status}`,
    `- **Deterministic risk:** ${analysis.origin.risk}/100`,
    '',
    '## Blast-radius summary',
    '',
    '| Signal | Value |',
    '| --- | --- |',
    `| Affected assets | ${analysis.summary.affectedAssets} |`,
    `| Isolated assets | ${analysis.summary.isolatedAssets} |`,
    `| Critical-status assets in radius | ${analysis.summary.criticalAssets} |`,
    `| Modelled reach | ${analysis.summary.reach} hops |`,
    `| Traffic at risk | ${analysis.summary.trafficAtRisk}% |`,
    `| Post-failure resilience | ${analysis.summary.resilienceScore}/100 |`,
    '',
    `Severity split: ${Object.entries(severityCounts).map(([severity, count]) => `${severity} ${count}`).join(' · ') || 'none'}.`,
    '',
    '## Impacted assets',
    '',
    '| Asset | Hop | Severity | Traffic share | Path from origin | Why |',
    '| --- | --- | --- | --- | --- | --- |',
    ...impactRows,
    '',
    '## Deterministic topology snapshot',
    '',
    `- Nodes: ${analysis.graph.summary.nodes}`,
    `- Links: ${analysis.graph.summary.edges}`,
    `- Protected links: ${analysis.graph.summary.protectedEdges}`,
    `- Single-homed links: ${analysis.graph.summary.singleHomedEdges}`,
    '',
    '## Origin resilience',
    '',
    `Score **${resilience.score}/100** (grade ${resilience.grade}).`,
    '',
    '| Component | Score | Weight | Detail |',
    '| --- | --- | --- | --- |',
    ...componentRows,
    '',
    `Weakest component recommendation: ${resilience.recommendation}`,
    '',
    '## Recommended actions',
    '',
    ...analysis.recommendations.map((recommendation) => `1. ${recommendation}`),
    '',
    '## Provenance',
    '',
    'Every figure is derived from the bundled deterministic catalogue and its seeded topology. This drill report is a planning aid, not a measurement of a real network.',
    ''
  ].join('\n');

  return drillReportSchema.parse({
    assetId: analysis.origin.id,
    assetName: analysis.origin.name,
    filename: `cyberscape-drill-${analysis.origin.id}.md`,
    markdown,
    generatedAt
  });
}

const SEVERITY_WEIGHT: Record<string, number> = {
  low: 10,
  medium: 25,
  high: 45,
  critical: 70
};

const RECOMMENDATIONS: Record<string, string[]> = {
  cable_cut: [
    'Confirm protection switching on every diverse path before dispatching a repair vessel.',
    'Cap new demand on the surviving span so latency does not cascade into congestion collapse.',
    'Stage the repair from both landing stations and keep the southern branch on standby.'
  ],
  ddos: [
    'Enable volumetric scrubbing at the nearest exchange and preserve clean transit for control planes.',
    'Rate-limit the most targeted prefix before the scrubbing centre saturates.',
    'Verify that out-of-band management remains reachable throughout the surge.'
  ],
  bgp_hijack: [
    'Publish an RPKI invalid announcement alert for the hijacked prefix.',
    'Contact the upstream transit provider and ask for a route leak filter on the session.',
    'Keep the legitimate announcement live so traffic can reconverge when the leak clears.'
  ],
  ixp_outage: [
    'Shift peer sessions to private interconnects and verify capacity on each alternate path.',
    'Protect route-server-only members from a simultaneous withdrawal storm.',
    'Restore the fabric in stages, starting with the largest traffic members.'
  ],
  datacenter_failure: [
    'Drain the affected campus and confirm that dual-fed neighbours still have headroom.',
    'Check cooling and power redundancy before restoring any high-density workload.',
    'Rehearse the failover path with synthetic traffic before the facility returns to service.'
  ],
  reroute_traffic: [
    'Compare latency and utilisation on the alternate path before committing the shift.',
    'Move traffic in weighted steps so no single span crosses its congestion threshold.',
    'Keep a rollback path warm until the new route has held for a full peak cycle.'
  ]
};

export function simulate(request: SimulationRequest): SimulationResult {
  const action = ACTIONS.find((candidate) => candidate.id === request.action);
  if (!action) {
    throw new ApiError(`Unknown action "${request.action}"`, 400, 'UNKNOWN_ACTION');
  }

  const target = findEntity(request.targetId);
  if (!target) {
    throw new ApiError(`No ${PRODUCT.entitySingular} matches "${request.targetId}"`, 404, 'ENTITY_NOT_FOUND');
  }

  const seed = request.seed?.trim() || target.id;
  const rng = createRng(hashSeed(`${seed}:${request.action}:${target.id}:${request.horizonHours}`));
  const severity = SEVERITY_WEIGHT[action.severity] ?? 25;
  const impactScore = round(clamp(severity + request.intensity * 28 + (rng() * 8 - 4)), 1);

  const timeline = Array.from({ length: 7 }, (_, index) => {
    const fraction = index / 6;
    const hour = Math.round(fraction * request.horizonHours);
    const noise = rng() * 6 - 3;
    return {
      hour,
      availability: round(clamp(100 - impactScore * fraction * 0.9 + noise), 1),
      load: round(clamp(25 + impactScore * fraction * 0.8 + noise), 1),
      risk: round(clamp(impactScore * fraction + noise), 1)
    };
  });

  const sameCategory = ENTITIES.filter(
    (candidate) => candidate.id !== target.id && candidate.category === target.category
  );
  const affected = sameCategory.slice(0, 3).map((candidate, index) => {
    const adjusted = impactScore - index * 12;
    const level = adjusted >= 70 ? 'critical' : adjusted >= 45 ? 'high' : adjusted >= 20 ? 'medium' : 'low';
    return {
      id: candidate.id,
      name: candidate.name,
      category: candidate.category,
      severity: level as 'low' | 'medium' | 'high' | 'critical'
    };
  });

  return simulationResultSchema.parse({
    id: randomUUID(),
    action: request.action,
    actionLabel: action.label,
    targetId: target.id,
    seed,
    targetName: target.name,
    impactScore,
    affected,
    timeline,
    recommendations: RECOMMENDATIONS[request.action] ?? RECOMMENDATIONS[ACTIONS[0]?.id ?? 'cable_cut'] ?? [],
    createdAt: new Date().toISOString()
  });
}

function summaryAnswer(): string {
  const summary = analyticsSummary();
  const worst = summary.topRisks[0];
  return [
    `${PRODUCT.name} is tracking ${summary.total} ${PRODUCT.entityLabel} across ${CATEGORIES.length} categories.`,
    `Average risk is ${summary.averageRisk}/100.`,
    worst ? `The highest-risk ${PRODUCT.entitySingular} right now is ${worst.name} at ${worst.risk}/100.` : '',
    `Ask me to focus ${PRODUCT.entityArticle} ${PRODUCT.entitySingular}, open its dossier, or simulate an event.`
  ]
    .filter(Boolean)
    .join(' ');
}

export function respondToChat(request: ChatRequest): ChatResponse {
  const lower = request.message.toLowerCase();
  const entity = ENTITIES.find(
    (candidate) => lower.includes(candidate.name.toLowerCase()) || lower.includes(candidate.id)
  );
  const action = ACTIONS.find((candidate) => lower.includes(candidate.label.toLowerCase()));
  const category = CATEGORIES.find((candidate) => lower.includes(candidate.toLowerCase()));
  const wantsRisk = /risk|worst|critical|danger|threat/.test(lower);
  const wantsSeed = /seed|determin/.test(lower);

  const actions: ChatResponse['actions'] = [];
  let message: string;

  if (entity) {
    actions.push({ type: 'focus_entity', label: `Open ${entity.name}`, params: { entityId: entity.id } });
    if (action) {
      actions.push({
        type: 'run_simulation',
        label: `Simulate ${action.label}`,
        params: { action: action.id, targetId: entity.id }
      });
      message = `${entity.name} is a ${entity.category.toLowerCase()} ${PRODUCT.entitySingular} in ${entity.region}, currently ${entity.status}. ${action.label} has been queued as a simulation target.`;
    } else {
      actions.push({ type: 'open_page', label: 'Open simulator', params: { page: 'simulator' } });
      message = `${entity.name} is a ${entity.category.toLowerCase()} ${PRODUCT.entitySingular} in ${entity.region}, currently ${entity.status}. ${entity.summary}`;
    }
  } else if (wantsSeed) {
    message =
      'Every asset is a pure function of its 64-bit seed. The seed deterministically drives topology, capacity, peering, redundancy, and failure domains — so the same seed always reconstructs the same network, down to the spare port on the last switch. Fork a seed when you want a parallel branch without losing the original.';
    actions.push({ type: 'open_page', label: 'Open the atlas', params: { page: 'catalog' } });
  } else if (wantsRisk) {
    const summary = analyticsSummary();
    message = `${summary.topRisks.map((item) => `${item.name} (${item.risk}/100)`).join(', ')} are the current risk leaders. ${summary.byStatus.critical ?? 0} ${PRODUCT.entityLabel} are flagged critical.`;
    actions.push({ type: 'open_page', label: 'Open risk-ranked assets', params: { page: 'catalog', sort: 'risk' } });
  } else if (category) {
    const members = ENTITIES.filter((candidate) => candidate.category === category);
    message = `${members.length} ${PRODUCT.entityLabel} are classified as ${category}: ${members
      .slice(0, 4)
      .map((member) => member.name)
      .join(', ')}.`;
    actions.push({ type: 'open_page', label: `Show ${category}`, params: { page: 'catalog', category } });
  } else if (action) {
    message = `${action.label}: ${action.description} Pick ${PRODUCT.entityArticle} ${PRODUCT.entitySingular} and I can run it in the simulator.`;
    actions.push({ type: 'open_page', label: 'Open simulator', params: { page: 'simulator', action: action.id } });
  } else if (/help|what can|how do/.test(lower)) {
    message = `I can focus ${PRODUCT.entityArticle} ${PRODUCT.entitySingular}, filter the catalogue, explain the deterministic seed, or run a simulation. Try "Which assets are most at risk?" or "Simulate a cable cut on Red Sea Spine".`;
    actions.push({ type: 'answer', label: 'Show me the catalogue', params: { page: 'catalog' } });
  } else {
    message = summaryAnswer();
    actions.push({ type: 'open_page', label: 'Explore the catalogue', params: { page: 'catalog' } });
  }

  return chatResponseSchema.parse({
    message,
    conversationId: request.conversationId ?? randomUUID(),
    actions,
    metadata: {
      model: request.model,
      tokensUsed: Math.max(16, Math.ceil((request.message.length + message.length) / 4)),
      latencyMs: 30 + (hashSeed(lower) % 120)
    }
  });
}

export function encodeShareLink(payload: ShareLink): string {
  const validated = shareLinkSchema.parse(payload);
  return Buffer.from(JSON.stringify(validated), 'utf8').toString('base64url');
}

export function decodeShareLink(token: string): ShareLink {
  const json = Buffer.from(token, 'base64url').toString('utf8');
  try {
    return shareLinkSchema.parse(JSON.parse(json));
  } catch {
    throw new ApiError('Share link is not valid', 400, 'INVALID_SHARE_LINK');
  }
}

/** Aggregate counts used by the overview and the capabilities endpoint. */
export function capabilities() {
  return {
    product: PRODUCT.name,
    tagline: PRODUCT.tagline,
    entityLabel: PRODUCT.entityLabel,
    entitySingular: PRODUCT.entitySingular,
    categories: CATEGORIES,
    regions: REGIONS,
    statuses: STATUSES,
    metrics: METRICS,
    actions: ACTIONS
  };
}
