import { Router, type Request } from 'express';
import { z } from 'zod';

import {
  blastRadiusRequestSchema,
  chatRequestSchema,
  catalogQuerySchema,
  shareLinkSchema,
  simulationRequestSchema,
  topologyQuerySchema,
  type CatalogQuery,
  type TopologyQuery
} from '@cyberscape/shared';

import { asyncHandler, requireAuthenticated, validateBody, validateQuery } from './middleware.js';
import { fetchBgpState } from '../providers/ripe.js';
import { workspaceStore } from '../store/workspaceStore.js';
import { renderStudyReport, studyReportFilename } from '../domain/studyReport.js';
import {
  analyticsSummary,
  blastRadius,
  capabilities,
  decodeShareLink,
  encodeShareLink,
  getEntityDetail,
  incidentDrillReport,
  listEntities,
  resilienceReport,
  chokepointReport,
  respondToChat,
  simulate,
  topologyGraph
} from '../domain/engine.js';

export const apiRouter = Router();

function validatedQueryOf<T>(req: Request): T {
  return (req as Request & { validatedQuery: T }).validatedQuery;
}

function queryOf(req: Request): CatalogQuery {
  return validatedQueryOf<CatalogQuery>(req);
}

apiRouter.get('/v1/version', (_req, res) => {
  res.json({ name: 'CyberScape', version: '1.0.0', apiVersion: 'v1' });
});

apiRouter.get('/v1/capabilities', (_req, res) => {
  res.json(capabilities());
});

apiRouter.get('/v1/catalog', validateQuery(catalogQuerySchema), (req, res) => {
  res.json(listEntities(queryOf(req)));
});

apiRouter.get('/v1/catalog/:id', (req, res, next) => {
  try {
    res.json(getEntityDetail(req.params.id ?? ''));
  } catch (error) {
    next(error);
  }
});

apiRouter.get('/v1/analytics/summary', (_req, res) => {
  res.json(analyticsSummary());
});

apiRouter.get('/v1/analytics/resilience', (_req, res) => {
  res.json(resilienceReport());
});

/** Rank every asset by how much route length its removal adds. */
apiRouter.get('/v1/analytics/chokepoints', (_req, res) => {
  res.json(chokepointReport());
});

apiRouter.get('/v1/topology/graph', validateQuery(topologyQuerySchema), (req, res, next) => {
  try {
    const query = validatedQueryOf<TopologyQuery>(req);
    res.json(topologyGraph(query.focusId, query.hops));
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/v1/topology/blast-radius', validateBody(blastRadiusRequestSchema), (req, res, next) => {
  try {
    res.status(201).json(blastRadius(req.body));
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/v1/topology/blast-radius/report', validateBody(blastRadiusRequestSchema), (req, res, next) => {
  try {
    res.status(201).json(incidentDrillReport(req.body));
  } catch (error) {
    next(error);
  }
});

const bgpInput = z.object({ resource: z.string().trim().regex(/^(?:AS)?[0-9]{1,10}$/i), projectId: z.string().uuid().optional() });
apiRouter.post('/v1/network/bgp-state', validateBody(bgpInput), asyncHandler(async (req, res) => {
  const snapshot = await fetchBgpState(req.body.resource.toUpperCase().startsWith('AS') ? req.body.resource.toUpperCase() : `AS${req.body.resource}`);
  if (req.body.projectId) {
    // The observation itself is public; saving it into a study is not.
    const principal = req.principal;
    if (!principal) {
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to save an observation to a study.' } });
      return;
    }
    await workspaceStore.addRun(req.body.projectId, `RIPE RIS BGP observation: ${snapshot.resource}`, snapshot, principal.user.id);
  }
  res.status(201).json({ snapshot, saved: Boolean(req.body.projectId) });
}));

const projectInput = z.object({
  name: z.string().trim().min(1).max(100),
  seed: z.string().trim().min(1).max(120),
  notes: z.string().trim().max(2000).default('')
});

const projectPatchInput = projectInput
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: 'Provide at least one field to update' });

/*
 * Saved studies are per-account data: every route below requires a signed-in
 * caller and only ever touches that caller's studies. The simulator,
 * catalogue, network observations, share links and assistant stay public.
 */
apiRouter.get('/v1/workspaces', requireAuthenticated(), asyncHandler(async (req, res) => {
  res.json({ projects: await workspaceStore.list(req.principal!.user.id) });
}));

apiRouter.get('/v1/workspaces/:id', requireAuthenticated(), asyncHandler(async (req, res) => {
  res.json({ project: await workspaceStore.get(req.params.id ?? '', req.principal!.user.id) });
}));

apiRouter.post('/v1/workspaces', requireAuthenticated(), validateBody(projectInput), asyncHandler(async (req, res) => {
  res.status(201).json({ project: await workspaceStore.create(req.body, req.principal!.user.id) });
}));

apiRouter.patch('/v1/workspaces/:id', requireAuthenticated(), validateBody(projectPatchInput), asyncHandler(async (req, res) => {
  res.json({ project: await workspaceStore.update(req.params.id ?? '', req.body, req.principal!.user.id) });
}));

apiRouter.get('/v1/workspaces/:id/report', requireAuthenticated(), asyncHandler(async (req, res) => {
  const project = await workspaceStore.get(req.params.id ?? '', req.principal!.user.id);
  res.json({ filename: studyReportFilename(project), markdown: renderStudyReport(project) });
}));

apiRouter.delete('/v1/workspaces/:id', requireAuthenticated(), asyncHandler(async (req, res) => {
  await workspaceStore.remove(req.params.id ?? '', req.principal!.user.id);
  res.status(204).end();
}));

apiRouter.post('/v1/workspaces/:id/runs', requireAuthenticated(), validateBody(simulationRequestSchema), asyncHandler(async (req, res) => {
  const result = simulate(req.body);
  const project = await workspaceStore.addRun(req.params.id ?? '', result.actionLabel, result, req.principal!.user.id);
  res.status(201).json({ project, result });
}));

apiRouter.delete('/v1/workspaces/:id/runs/:runId', requireAuthenticated(), asyncHandler(async (req, res) => {
  res.json({ project: await workspaceStore.removeRun(req.params.id ?? '', req.params.runId ?? '', req.principal!.user.id) });
}));

apiRouter.post(
  '/v1/simulate',
  validateBody(simulationRequestSchema),
  asyncHandler(async (req, res) => {
    res.status(201).json(simulate(req.body));
  })
);

apiRouter.post(
  '/v1/ai/chat',
  validateBody(chatRequestSchema),
  asyncHandler(async (req, res) => {
    res.json(respondToChat(req.body));
  })
);

apiRouter.post(
  '/v1/share-links',
  validateBody(shareLinkSchema),
  asyncHandler(async (req, res) => {
    const token = encodeShareLink(req.body);
    res.status(201).json({ token, path: `/?share=${token}` });
  })
);

apiRouter.get('/v1/share-links/:token', (req, res, next) => {
  try {
    res.json({ payload: decodeShareLink(req.params.token ?? '') });
  } catch (error) {
    next(error);
  }
});
