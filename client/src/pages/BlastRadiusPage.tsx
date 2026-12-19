import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, Loader2, Play, ShieldAlert, Waypoints } from 'lucide-react';

import type {
  BlastRadiusResult,
  ChokepointReport,
  DrillReport,
  ResilienceReport,
  TopologyNode
} from '@cyberscape/shared';

import { useToast } from '../components/Toast';
import { ErrorNote, Panel, ScoreBar, Spinner, StatCard } from '../components/ui';
import { apiGet, apiPost, buildQuery } from '../lib/api';
import { cx, downloadText, severityTone } from '../lib/format';
import type { CatalogResponse } from '../lib/types';

const SEVERITY_COLORS: Record<string, string> = {
  critical: '#fb7185',
  high: '#fb923c',
  medium: '#fbbf24',
  low: '#38bdf8'
};

const CHART = { width: 380, height: 320, centerX: 190, centerY: 160, radius: 126 };

function layoutNodes(nodes: TopologyNode[]) {
  return nodes.map((node, index) => {
    const angle = (index / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
    return {
      ...node,
      x: CHART.centerX + Math.cos(angle) * CHART.radius,
      y: CHART.centerY + Math.sin(angle) * CHART.radius
    };
  });
}

function DependencyMap({ result }: { result: BlastRadiusResult }) {
  const nodes = useMemo(() => layoutNodes(result.graph.nodes), [result.graph.nodes]);
  const positions = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const impacts = useMemo(() => new Map(result.impacts.map((impact) => [impact.id, impact.severity])), [result.impacts]);
  const isHot = (id: string) => id === result.origin.id || impacts.has(id);

  return (
    <svg
      viewBox={`0 0 ${CHART.width} ${CHART.height}`}
      width="100%"
      role="img"
      aria-label={`Dependency graph around ${result.origin.name}: ${result.summary.affectedAssets} affected assets`}
      className="overflow-visible"
    >
      {result.graph.edges.map((edge) => {
        const source = positions.get(edge.source);
        const target = positions.get(edge.target);
        if (!source || !target) return null;
        const hot = isHot(edge.source) && isHot(edge.target);
        return (
          <line
            key={edge.id}
            x1={source.x}
            y1={source.y}
            x2={target.x}
            y2={target.y}
            stroke={hot ? 'rgb(56 189 248 / 0.45)' : 'rgb(255 255 255 / 0.08)'}
            strokeWidth={hot ? 1.4 : 0.8}
            strokeDasharray={edge.redundancy === 'single' ? '3 3' : undefined}
          >
            <title>{`${edge.relation} · ${edge.capacityGbps} Gbps · ${edge.latencyMs} ms · ${edge.redundancy}`}</title>
          </line>
        );
      })}

      {nodes.map((node) => {
        const isOrigin = node.id === result.origin.id;
        const severity = impacts.get(node.id);
        const color = isOrigin ? 'var(--color-brand-400)' : severity ? SEVERITY_COLORS[severity] : 'rgb(255 255 255 / 0.28)';
        const radius = isOrigin ? 9 : severity ? 7 : 4.5;
        const showLabel = isOrigin || Boolean(severity);
        return (
          <g key={node.id}>
            {isOrigin ? (
              <circle cx={node.x} cy={node.y} r={radius + 6} fill="none" stroke={color} strokeOpacity="0.4" strokeDasharray="3 3" />
            ) : null}
            <circle cx={node.x} cy={node.y} r={radius} fill={color} stroke="var(--color-surface-sunken)" strokeWidth="1.5">
              <title>{`${node.name} · ${node.category} · ${node.status} · risk ${node.risk}`}</title>
            </circle>
            {showLabel ? (
              <text
                x={node.x}
                y={node.y < CHART.centerY ? node.y - 13 : node.y + 18}
                textAnchor="middle"
                fontSize="8"
                fill={isOrigin ? 'var(--color-brand-200)' : 'var(--color-ink-muted)'}
              >
                {node.name.length > 18 ? `${node.name.slice(0, 17)}…` : node.name}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

export function BlastRadiusPage() {
  const { addToast } = useToast();
  const [assetId, setAssetId] = useState('');
  const [intensity, setIntensity] = useState(0.7);
  const [maxHops, setMaxHops] = useState(3);

  const catalog = useQuery({
    queryKey: ['catalog', 'blast-radius'],
    queryFn: () => apiGet<CatalogResponse>(`/catalog${buildQuery({ pageSize: 100, sort: 'name' })}`),
    staleTime: 60_000
  });

  const assets = catalog.data?.items ?? [];
  const selectedId = assetId || assets[0]?.id || '';
  const selected = assets.find((asset) => asset.id === selectedId) ?? null;

  const analysis = useMutation({
    mutationFn: (id: string) =>
      apiPost<BlastRadiusResult>('/topology/blast-radius', { assetId: id, intensity, maxHops }),
    onSuccess: (result) => {
      addToast({
        type: result.summary.isolatedAssets > 0 ? 'warning' : 'success',
        title: `Blast radius modelled for ${result.origin.name}`,
        message: `${result.summary.affectedAssets} affected · ${result.summary.isolatedAssets} isolated · resilience ${result.summary.resilienceScore}/100`
      });
    },
    onError: (error) => addToast({ type: 'error', title: 'Analysis failed', message: error.message })
  });

  const drill = useMutation({
    mutationFn: (id: string) =>
      apiPost<DrillReport>('/topology/blast-radius/report', { assetId: id, intensity, maxHops }),
    onSuccess: (report) => {
      downloadText(report.filename, report.markdown);
      addToast({ type: 'success', title: 'Drill report exported', message: report.filename });
    },
    onError: (error) => addToast({ type: 'error', title: 'Could not export drill', message: error.message })
  });

  const resilience = useQuery({
    queryKey: ['resilience'],
    queryFn: () => apiGet<ResilienceReport>('/analytics/resilience'),
    staleTime: 60_000
  });

  const chokepoints = useQuery({
    queryKey: ['chokepoints'],
    queryFn: () => apiGet<ChokepointReport>('/analytics/chokepoints'),
    staleTime: 60_000
  });

  const busy = analysis.isPending || drill.isPending;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-2xs font-semibold uppercase tracking-[0.18em] text-brand-300">Failure analysis</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">Blast radius</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-ink-muted">
          Pick an asset, take it out of the deterministic topology, and see exactly what loses a path, what
          loses every path, and where the detours grow. The same asset and intensity always produce the same
          finding.
        </p>
      </div>

      <section className="card p-4">
        <div className="grid gap-3 md:grid-cols-[1.4fr_1fr_0.8fr_auto_auto] md:items-end">
          <div>
            <label className="label" htmlFor="blast-asset">
              Failed asset
            </label>
            <select
              id="blast-asset"
              className="select"
              value={selectedId}
              onChange={(event) => setAssetId(event.target.value)}
              disabled={catalog.isPending}
            >
              {assets.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.name} · {asset.category}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="blast-intensity">
              Intensity · {Math.round(intensity * 100)}%
            </label>
            <input
              id="blast-intensity"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={intensity}
              onChange={(event) => setIntensity(Number(event.target.value))}
              className="w-full accent-brand-500"
            />
          </div>
          <div>
            <label className="label" htmlFor="blast-hops">
              Modelled reach
            </label>
            <select
              id="blast-hops"
              className="select"
              value={maxHops}
              onChange={(event) => setMaxHops(Number(event.target.value))}
            >
              {[1, 2, 3, 4].map((hops) => (
                <option key={hops} value={hops}>
                  {hops} hop{hops === 1 ? '' : 's'}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!selectedId || busy}
            onClick={() => selectedId && analysis.mutate(selectedId)}
          >
            {analysis.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Analyse
          </button>
          <button
            type="button"
            className="btn"
            disabled={!selectedId || busy}
            onClick={() => selectedId && drill.mutate(selectedId)}
            title="Download the incident drill as Markdown"
          >
            {drill.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Drill report
          </button>
        </div>
        {selected ? (
          <p className="mt-2 text-2xs text-ink-faint">
            {selected.summary}
          </p>
        ) : null}
      </section>

      {analysis.isError ? <ErrorNote message={(analysis.error as Error).message} onRetry={() => analysis.mutate(selectedId)} /> : null}

      {analysis.data ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Affected assets" value={analysis.data.summary.affectedAssets} hint={`Within ${analysis.data.maxHops} hops`} icon={<Waypoints className="h-4 w-4" />} />
            <StatCard label="Isolated" value={analysis.data.summary.isolatedAssets} hint="Lose every path to the main network" icon={<ShieldAlert className="h-4 w-4" />} tone="danger" />
            <StatCard label="Traffic at risk" value={`${analysis.data.summary.trafficAtRisk}%`} hint="Severity-weighted share" icon={<Waypoints className="h-4 w-4" />} tone="caution" />
            <StatCard label="Resilience after failure" value={`${analysis.data.summary.resilienceScore}/100`} hint={`Origin: ${analysis.data.origin.name}`} icon={<ShieldAlert className="h-4 w-4" />} tone="info" />
          </section>

          <div className="grid gap-5 xl:grid-cols-[1.1fr_0.9fr]">
            <Panel
              title="Dependency graph"
              description="Solid lines are protected or dual paths; dashed lines are single-homed. Hover any node or link for its numbers."
            >
              <DependencyMap result={analysis.data} />
              <div className="mt-2 flex flex-wrap gap-3 text-3xs text-ink-faint">
                <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-400" /> failed asset</span>
                {Object.entries(SEVERITY_COLORS).map(([severity, color]) => (
                  <span key={severity} className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                    {severity}
                  </span>
                ))}
              </div>
            </Panel>

            <Panel title="What breaks" description="Ranked by severity, then by how close the asset sits to the failure.">
              {analysis.data.impacts.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  Nothing within the modelled reach loses connectivity. Widen the reach or raise the intensity
                  to test a harsher failure.
                </p>
              ) : (
                <ul className="space-y-2">
                  {analysis.data.impacts.map((impact) => (
                    <li key={impact.id} className="rounded-xl border border-line bg-surface-sunken/40 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cx('chip capitalize', severityTone(impact.severity))}>{impact.severity}</span>
                        <span className="text-sm font-semibold text-ink">{impact.name}</span>
                        <span className="text-2xs text-ink-faint">{impact.category} · {impact.region}</span>
                        <span className="ml-auto font-mono text-2xs text-ink-muted">hop {impact.hop} · {impact.trafficShare}% traffic</span>
                      </div>
                      <p className="mt-1 text-2xs text-ink-muted">{impact.reason}</p>
                      <p className="mt-0.5 truncate font-mono text-3xs text-ink-faint" title={impact.path.join(' → ')}>
                        {impact.path.join(' → ')}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-4 border-t border-line pt-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">Recommended actions</h3>
                <ol className="mt-1.5 space-y-1.5 text-2xs text-ink-muted">
                  {analysis.data.recommendations.map((recommendation) => (
                    <li key={recommendation} className="flex gap-2">
                      <span className="text-brand-300">▸</span>
                      {recommendation}
                    </li>
                  ))}
                </ol>
              </div>
            </Panel>
          </div>
        </>
      ) : analysis.isPending ? (
        <div className="card"><Spinner label="Propagating the failure…" /></div>
      ) : (
        <div className="card flex min-h-[220px] flex-col items-center justify-center p-8 text-center">
          <Waypoints className="h-8 w-8 text-brand-300" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-ink">No analysis yet</h2>
          <p className="mt-1 max-w-md text-sm text-ink-muted">
            Choose a failed asset and run the analysis to see the dependency graph, the affected assets, and the
            recommended actions.
          </p>
        </div>
      )}

      <Panel
        title="Topology chokepoints"
        description="Every asset removed in turn: the extra hops the remaining routes absorb, and the routes that would be severed. Higher is more critical."
        actions={
          chokepoints.data?.worst ? (
            <span className="chip">Worst: {chokepoints.data.worst.replace(/-/g, ' ')}</span>
          ) : null
        }
      >
        {chokepoints.isPending ? (
          <Spinner label="Cutting the topology…" />
        ) : chokepoints.isError ? (
          <ErrorNote message={(chokepoints.error as Error).message} onRetry={() => chokepoints.refetch()} />
        ) : (
          <ul className="space-y-2">
            {chokepoints.data?.items.slice(0, 6).map((item, index) => (
              <li key={item.id} className="rounded-xl border border-line bg-surface-sunken/40 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-2xs text-ink-faint">{String(index + 1).padStart(2, '0')}</span>
                  <button
                    type="button"
                    className="text-sm font-semibold text-ink transition-colors hover:text-brand-200"
                    onClick={() => {
                      setAssetId(item.id);
                      analysis.mutate(item.id);
                    }}
                  >
                    {item.name}
                  </button>
                  <span className="text-2xs text-ink-faint">{item.category} · {item.region}</span>
                  <span className="ml-auto font-mono text-2xs text-ink-muted">
                    +{item.extraHops} hops{item.severedPairs > 0 ? ` · ${item.severedPairs} severed` : ''}
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/5">
                  <div
                    className="h-full rounded-full bg-brand-400"
                    style={{
                      width: `${Math.max(
                        3,
                        (item.extraHops / Math.max(1, chokepoints.data?.items[0]?.extraHops ?? 1)) * 100
                      )}%`
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="Resilience scoring"
        description="Each asset scored across its declared resilience, topology redundancy, path diversity, exposure, and capacity headroom. Weakest first."
        actions={
          resilience.data ? (
            <span className="chip">Portfolio average {resilience.data.averageScore}/100</span>
          ) : null
        }
      >
        {resilience.isPending ? (
          <Spinner label="Scoring the atlas…" />
        ) : resilience.isError ? (
          <ErrorNote message={(resilience.error as Error).message} onRetry={() => resilience.refetch()} />
        ) : resilience.data ? (
          <>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {Object.entries(resilience.data.byGrade).map(([grade, count]) => (
                <span key={grade} className={cx('chip', grade === 'F' || grade === 'D' ? 'text-rose-200' : grade === 'C' ? 'text-amber-200' : 'text-emerald-200')}>
                  {grade} · {count}
                </span>
              ))}
            </div>
            <ul className="space-y-2">
              {resilience.data.items.slice(0, 6).map((item) => (
                <li key={item.id} className="rounded-xl border border-line bg-surface-sunken/40 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="text-sm font-semibold text-ink transition-colors hover:text-brand-200"
                      onClick={() => {
                        setAssetId(item.id);
                        analysis.mutate(item.id);
                      }}
                    >
                      {item.name}
                    </button>
                    <span className="text-2xs text-ink-faint">{item.category} · {item.region}</span>
                    <span className="chip ml-auto">{item.grade}</span>
                    <span className="font-mono text-2xs text-ink-muted">{item.score}/100</span>
                  </div>
                  <div className="mt-2">
                    <ScoreBar score={item.score} />
                  </div>
                  <p className="mt-1.5 text-2xs text-ink-muted">{item.recommendation}</p>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-3xs text-ink-faint">
                    {item.components.map((component) => (
                      <span key={component.key} title={component.detail}>
                        {component.label} {component.score}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Panel>
    </div>
  );
}
