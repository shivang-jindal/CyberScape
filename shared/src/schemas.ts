import { z } from 'zod';

import { ACTION_IDS, CATEGORIES, REGIONS, STATUSES } from './constants.js';

export const entitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(CATEGORIES),
  region: z.enum(REGIONS),
  status: z.enum(STATUSES),
  summary: z.string().min(1),
  metrics: z.record(z.number()),
  tags: z.array(z.string())
});

export const catalogQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.enum(CATEGORIES).optional(),
  region: z.enum(REGIONS).optional(),
  status: z.enum(STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
  sort: z.enum(['name', 'risk']).default('name')
});

export const entityDetailSchema = z.object({
  entity: entitySchema,
  riskScore: z.number().min(0).max(100),
  history: z.array(
    z.object({
      period: z.string(),
      value: z.number()
    })
  ),
  related: z.array(entitySchema)
});

export const simulationRequestSchema = z.object({
  action: z.enum(ACTION_IDS),
  targetId: z.string().min(1).max(120),
  seed: z.string().trim().min(1).max(120).optional(),
  intensity: z.number().min(0).max(1).default(0.5),
  horizonHours: z.number().int().min(1).max(72).default(24)
});

export const simulationResultSchema = z.object({
  id: z.string().uuid(),
  action: z.string(),
  actionLabel: z.string(),
  targetId: z.string(),
  seed: z.string().optional(),
  targetName: z.string(),
  impactScore: z.number().min(0).max(100),
  affected: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      category: z.string(),
      severity: z.enum(['low', 'medium', 'high', 'critical'])
    })
  ),
  timeline: z.array(
    z.object({
      hour: z.number().int().min(0),
      availability: z.number().min(0).max(100),
      load: z.number().min(0).max(100),
      risk: z.number().min(0).max(100)
    })
  ),
  recommendations: z.array(z.string()),
  createdAt: z.string()
});

export const chatRequestSchema = z.object({
  message: z.string().trim().min(1).max(600),
  conversationId: z.string().uuid().optional(),
  model: z.string().max(60).default('cyberscape-1')
});

export const chatActionSchema = z.object({
  type: z.enum(['focus_entity', 'open_page', 'run_simulation', 'answer']),
  label: z.string(),
  params: z.record(z.unknown()).default({})
});

export const chatResponseSchema = z.object({
  message: z.string(),
  conversationId: z.string().uuid(),
  actions: z.array(chatActionSchema),
  metadata: z.object({
    model: z.string(),
    tokensUsed: z.number().int().nonnegative(),
    latencyMs: z.number().int().nonnegative()
  })
});

/** A complete, replayable simulator scenario embedded in a share link. */
export const simulationShareSchema = simulationRequestSchema.pick({
  action: true,
  targetId: true,
  intensity: true,
  horizonHours: true
});

export const shareLinkSchema = z.object({
  entityId: z.string().min(1).optional(),
  category: z.enum(CATEGORIES).optional(),
  q: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).optional(),
  simulation: simulationShareSchema.optional()
});

export const analyticsSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  byStatus: z.record(z.number().int().nonnegative()),
  byCategory: z.record(z.number().int().nonnegative()),
  averageRisk: z.number().min(0).max(100),
  topRisks: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      category: z.string(),
      risk: z.number().min(0).max(100)
    })
  )
});

/* -------------------------------------------------------------------------- */
/* Topology, blast radius, resilience, drill report                            */
/* -------------------------------------------------------------------------- */

export const EDGE_RELATIONS = ['backhaul', 'peering', 'transit', 'landing', 'power', 'protection'] as const;
export const IMPACT_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export const RESILIENCE_GRADES = ['A', 'B', 'C', 'D', 'F'] as const;

export const topologyQuerySchema = z.object({
  focusId: z.string().min(1).max(120).optional(),
  hops: z.coerce.number().int().min(1).max(4).default(2)
});

export const topologyNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  region: z.string().min(1),
  status: z.enum(STATUSES),
  risk: z.number().min(0).max(100)
});

export const topologyEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  relation: z.enum(EDGE_RELATIONS),
  capacityGbps: z.number().nonnegative(),
  latencyMs: z.number().nonnegative(),
  redundancy: z.enum(['single', 'dual', 'protected'])
});

export const topologyGraphSchema = z.object({
  nodes: z.array(topologyNodeSchema),
  edges: z.array(topologyEdgeSchema),
  focusId: z.string().nullable(),
  summary: z.object({
    nodes: z.number().int().nonnegative(),
    edges: z.number().int().nonnegative(),
    protectedEdges: z.number().int().nonnegative(),
    singleHomedEdges: z.number().int().nonnegative()
  })
});

export const blastRadiusRequestSchema = z.object({
  assetId: z.string().min(1).max(120),
  intensity: z.number().min(0).max(1).default(0.7),
  maxHops: z.number().int().min(1).max(4).default(3)
});

export const blastRadiusImpactSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  region: z.string().min(1),
  hop: z.number().int().positive(),
  severity: z.enum(IMPACT_SEVERITIES),
  /** Shortest dependency path from the failed asset, origin first. */
  path: z.array(z.string()).min(1),
  trafficShare: z.number().min(0).max(100),
  reason: z.string().min(1)
});

export const blastRadiusResultSchema = z.object({
  origin: topologyNodeSchema,
  intensity: z.number().min(0).max(1),
  maxHops: z.number().int().min(1).max(4),
  impacts: z.array(blastRadiusImpactSchema),
  graph: topologyGraphSchema,
  summary: z.object({
    affectedAssets: z.number().int().nonnegative(),
    criticalAssets: z.number().int().nonnegative(),
    isolatedAssets: z.number().int().nonnegative(),
    reach: z.number().int().nonnegative(),
    trafficAtRisk: z.number().min(0).max(100),
    resilienceScore: z.number().min(0).max(100)
  }),
  recommendations: z.array(z.string()).min(1)
});

export const resilienceComponentSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  score: z.number().min(0).max(100),
  weight: z.number().min(0).max(1),
  detail: z.string().min(1)
});

export const resilienceEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  region: z.string().min(1),
  status: z.enum(STATUSES),
  score: z.number().min(0).max(100),
  grade: z.enum(RESILIENCE_GRADES),
  components: z.array(resilienceComponentSchema).min(1),
  recommendation: z.string().min(1)
});

export const resilienceReportSchema = z.object({
  averageScore: z.number().min(0).max(100),
  byGrade: z.record(z.number().int().nonnegative()),
  items: z.array(resilienceEntrySchema)
});

export const drillReportSchema = z.object({
  assetId: z.string().min(1),
  assetName: z.string().min(1),
  filename: z.string().min(1),
  markdown: z.string().min(1),
  generatedAt: z.string()
});

export type TopologyQuery = z.infer<typeof topologyQuerySchema>;
export type TopologyNode = z.infer<typeof topologyNodeSchema>;
export type TopologyEdge = z.infer<typeof topologyEdgeSchema>;
export type TopologyGraph = z.infer<typeof topologyGraphSchema>;
export type BlastRadiusRequest = z.infer<typeof blastRadiusRequestSchema>;
export type BlastRadiusImpact = z.infer<typeof blastRadiusImpactSchema>;
export type BlastRadiusResult = z.infer<typeof blastRadiusResultSchema>;
export type ResilienceComponent = z.infer<typeof resilienceComponentSchema>;
export type ResilienceEntry = z.infer<typeof resilienceEntrySchema>;
export type ResilienceReport = z.infer<typeof resilienceReportSchema>;
export type DrillReport = z.infer<typeof drillReportSchema>;

export type CatalogQuery = z.infer<typeof catalogQuerySchema>;
export type EntityDetail = z.infer<typeof entityDetailSchema>;
export type SimulationRequest = z.infer<typeof simulationRequestSchema>;
export type SimulationResult = z.infer<typeof simulationResultSchema>;
export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ChatResponse = z.infer<typeof chatResponseSchema>;
export type ShareLink = z.infer<typeof shareLinkSchema>;
export type SimulationShare = z.infer<typeof simulationShareSchema>;
export type AnalyticsSummary = z.infer<typeof analyticsSummarySchema>;

/* -------------------------------------------------------------------------- */
/* Auth                                                                        */
/* -------------------------------------------------------------------------- */

/** A Firebase ID token is a JWT; bound its size before any parsing. */
export const googleSignInSchema = z.object({
  idToken: z.string().trim().min(20).max(10_000)
});

export const sessionUserSchema = z.object({
  id: z.string().min(1),
  email: z.string().email(),
  displayName: z.string().min(1).max(120),
  createdAt: z.string()
});

/** The payload every auth endpoint returns for a signed-in caller. */
export const authSessionSchema = z.object({
  user: sessionUserSchema
});

/* -------------------------------------------------------------------------- */
/* Topology chokepoints                                                       */
/* -------------------------------------------------------------------------- */

/** One asset's criticality as a cut point of the topology. */
export const chokepointEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(CATEGORIES),
  region: z.enum(REGIONS),
  status: z.enum(STATUSES),
  risk: z.number().min(0).max(100),
  /** Extra hops summed over every remaining ordered route when this asset fails. */
  extraHops: z.number().int().nonnegative(),
  /** Route pairs that lose connectivity entirely when this asset fails. */
  severedPairs: z.number().int().nonnegative()
});

export const chokepointReportSchema = z.object({
  total: z.number().int().nonnegative(),
  worst: z.string().nullable(),
  averageExtraHops: z.number().nonnegative(),
  items: z.array(chokepointEntrySchema)
});

export type ChokepointEntry = z.infer<typeof chokepointEntrySchema>;
export type ChokepointReport = z.infer<typeof chokepointReportSchema>;

export type GoogleSignIn = z.infer<typeof googleSignInSchema>;
export type SessionUser = z.infer<typeof sessionUserSchema>;
export type AuthSession = z.infer<typeof authSessionSchema>;
