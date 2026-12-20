import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Activity, Download, Loader2, Radio } from 'lucide-react';

import { apiGet, apiPost } from '../lib/api';
import { cx, downloadJson } from '../lib/format';
import { EmptyState, ErrorNote, Field, Panel, SectionHeading, StatCard } from '../components/ui';

type Project = { id: string; name: string };

type Snapshot = {
  resource: string;
  observedAt: string | null;
  fetchedAt: string;
  routeCount: number;
  sampledRoutes: number;
  uniquePrefixes: number;
  originCounts: Array<{ asn: string; routes: number }>;
  peerCounts: Array<{ peer: string; routes: number }>;
  originDiversity: {
    totalPrefixes: number;
    multiOriginPrefixes: number;
    examples: Array<{ prefix: string; origins: string[] }>;
  };
  routes: Array<{ prefix: string | null; path: string[]; peer: string | null; originAs: string | null }>;
  source: { name: string; url: string; coverage: string };
  registry: { holder: string | null; announced: boolean | null; country: string | null; registry: string | null } | null;
};

function RegistryContext({ registry }: { registry: Snapshot['registry'] }) {
  if (!registry) {
    return (
      <p className="text-xs text-ink-muted">
        Registry metadata was unavailable for this request; route observations are still available.
      </p>
    );
  }

  const rows = [
    { label: 'Registered holder', value: registry.holder ?? 'Not supplied' },
    { label: 'Seen as announced', value: registry.announced === null ? 'Not supplied' : registry.announced ? 'Yes' : 'No' },
    { label: 'Country', value: registry.country ?? 'Not supplied' },
    { label: 'Regional registry', value: registry.registry ?? 'Not supplied' }
  ];

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {rows.map((row) => (
        <div key={row.label}>
          <p className="text-3xs uppercase tracking-wider text-ink-faint">{row.label}</p>
          <p className="mt-1 text-sm text-ink">{row.value}</p>
        </div>
      ))}
    </div>
  );
}

function PathObservatory({
  prefix,
  nodes
}: {
  prefix: string | null;
  nodes: string[];
}) {
  const width = Math.max(660, nodes.length * 132);
  const step = (width - 124) / Math.max(1, nodes.length - 1);

  return (
    <div className="my-5 overflow-hidden rounded-xl border border-line bg-surface-sunken">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <p className="text-3xs font-semibold uppercase tracking-[0.18em] text-brand-300">Path observatory · selected prefix</p>
          <p className="mt-1 font-mono text-sm text-ink">{prefix ?? 'Prefix not supplied'}</p>
        </div>
        <span className="chip">{nodes.length} AS hops reported</span>
      </div>
      <div className="overflow-x-auto p-4">
        <svg
          role="img"
          aria-label={`Observed AS path for ${prefix ?? 'selected route'}`}
          viewBox={`0 0 ${width} 140`}
          className="h-36 w-full min-w-[660px]"
        >
          {nodes.map((asn, index) => {
            const x = 62 + index * step;
            const isTerminal = index === 0 || index === nodes.length - 1;
            return (
              <g key={`${asn}-${index}`}>
                {index < nodes.length - 1 ? (
                  <line x1={x + 26} y1="63" x2={x + step - 26} y2="63" stroke="var(--color-brand-500)" strokeOpacity="0.4" strokeWidth="2" />
                ) : null}
                <circle
                  cx={x}
                  cy="63"
                  r={isTerminal ? 25 : 20}
                  fill={asn === '…' ? 'var(--color-surface-raised)' : isTerminal ? 'var(--color-brand-900)' : 'var(--color-surface)'}
                  stroke={isTerminal ? 'var(--color-brand-300)' : 'var(--color-line)'}
                  strokeWidth="1.5"
                />
                <text x={x} y="67" textAnchor="middle" fill="var(--color-ink)" fontSize="10" fontFamily="monospace">
                  {asn === '…' ? '…' : `AS${asn}`}
                </text>
                <text x={x} y="112" textAnchor="middle" fill="var(--color-ink-faint)" fontSize="9">
                  {index === 0 ? 'RIS peer side' : index === nodes.length - 1 ? 'Origin side' : 'Transit hop'}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="px-4 pb-4 text-3xs text-ink-faint">
        Path order is displayed as returned by RIPE RIS. The line is a sequence of ASNs, not a geographic route or proof of
        physical connectivity.
      </p>
    </div>
  );
}

export function NetworkObservationsPage() {
  const [resource, setResource] = useState('AS13335');
  const [projectId, setProjectId] = useState('');
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);

  const projects = useQuery({ queryKey: ['workspaces'], queryFn: () => apiGet<{ projects: Project[] }>('/workspaces') });
  const query = useMutation({
    mutationFn: () =>
      apiPost<{ snapshot: Snapshot; saved: boolean }>('/network/bgp-state', {
        resource,
        ...(projectId ? { projectId } : {})
      })
  });

  const snapshot = query.data?.snapshot;
  const selectedRoute = snapshot?.routes[selectedRouteIndex] ?? snapshot?.routes[0];
  const routeNodes = selectedRoute?.path.length
    ? selectedRoute.path.length > 9
      ? [...selectedRoute.path.slice(0, 4), '…', ...selectedRoute.path.slice(-4)]
      : selectedRoute.path
    : [];

  return (
    <div className="space-y-5">
      <SectionHeading
        eyebrow="RIPE RIS observations"
        title="Inspect observed BGP routes"
        description="Fetch a current routing view for an autonomous system from RIPE NCC RIS collectors. Collector coverage is partial and varies over time."
      />

      <Panel title="Observation request" description="Enter an AS number to retrieve route state observed by RIPE RIS.">
        <form
          className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-start"
          onSubmit={(event) => {
            event.preventDefault();
            query.mutate();
          }}
        >
          <Field label="Autonomous system" htmlFor="bgp-resource" hint="AS number, for example AS13335.">
            <input
              id="bgp-resource"
              className="input font-mono"
              value={resource}
              onChange={(event) => setResource(event.target.value)}
              placeholder="AS13335"
              pattern="(AS)?[0-9]{1,10}"
              aria-describedby="bgp-resource-hint"
              required
            />
          </Field>
          <Field
            label="Save observation to"
            htmlFor="bgp-project"
            hint={projects.isPending ? 'Loading studies…' : 'Optional · attaches the snapshot to a network study.'}
          >
            <select
              id="bgp-project"
              className="select"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              disabled={projects.isPending}
            >
              <option value="">Do not save</option>
              {projects.data?.projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </Field>
          <button className="btn btn-primary md:mt-[1.55rem]" disabled={query.isPending}>
            {query.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Fetching routes…
              </>
            ) : (
              <>
                <Radio className="h-4 w-4" aria-hidden="true" />
                Fetch observed routes
              </>
            )}
          </button>
        </form>
        {projects.isError ? (
          <p className="mt-2 text-2xs text-danger">Studies could not be loaded; observations will not be saved.</p>
        ) : null}
      </Panel>

      {query.isError ? <ErrorNote message={(query.error as Error).message} onRetry={() => query.mutate()} /> : null}

      {snapshot ? (
        <>
          <Panel title="Registry context" description="RIPEstat AS Overview metadata, fetched alongside this RIS route observation.">
            <RegistryContext registry={snapshot.registry} />
            <p className="mt-3 text-3xs text-ink-faint">
              Registry announcement status is a separate RIPEstat summary and is not proof of route validity, ownership, or an incident.
            </p>
          </Panel>

          <div className="grid gap-3 md:grid-cols-3">
            <StatCard label="Routes reported" value={snapshot.routeCount.toLocaleString()} hint="Provider reported count" icon={<Activity className="h-4 w-4" aria-hidden="true" />} />
            <StatCard label="Distinct prefixes" value={snapshot.uniquePrefixes.toLocaleString()} hint="Prefixes in the returned route set" />
            <StatCard label="Returned samples" value={snapshot.sampledRoutes.toLocaleString()} hint="Up to 250 routes shown" />
          </div>

          <Panel
            title="Origin diversity"
            description="Prefixes in this response grouped by the origin AS on their routes."
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="chip">{snapshot.originDiversity.multiOriginPrefixes} multi-origin</span>
              <span className="text-xs text-ink-muted">
                of {snapshot.originDiversity.totalPrefixes} prefixes with a resolvable origin
              </span>
            </div>
            {snapshot.originDiversity.examples.length ? (
              <ul className="mt-3 space-y-1">
                {snapshot.originDiversity.examples.map((row) => (
                  <li
                    key={row.prefix}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-mono text-ink">{row.prefix}</span>
                    <span className="font-mono text-ink-muted">
                      {row.origins.map((asn) => `AS${asn}`).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-faint">
                Every prefix in this response resolves to a single origin AS.
              </p>
            )}
            <p className="mt-3 text-3xs text-ink-faint">
              Multiple origins can be legitimate (anycast, CDNs, traffic engineering) or a sign of a
              misannouncement. This is a triage signal, not a hijack determination.
            </p>
          </Panel>

          <Panel
            title={`${snapshot.resource} · BGP snapshot`}
            description={`Provider query time: ${snapshot.observedAt ?? 'not supplied'} · Retrieved: ${new Date(snapshot.fetchedAt).toLocaleString()}`}
            actions={
              <button
                className="btn text-xs"
                onClick={() => downloadJson(`bgp-${snapshot.resource.toLowerCase()}-${snapshot.fetchedAt.slice(0, 10)}.json`, snapshot)}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export JSON
              </button>
            }
          >
            <div className="mb-4 rounded-lg border border-caution/20 bg-caution/5 p-3 text-xs text-ink-muted">
              <span className="font-semibold text-caution">Coverage note.</span> {snapshot.source.coverage} Counts and paths are
              observations from this provider response, not a complete global routing view or a hijack determination.
            </div>

            {selectedRoute ? <PathObservatory prefix={selectedRoute.prefix} nodes={routeNodes} /> : null}

            {snapshot.routes.length === 0 ? (
              <EmptyState
                title="No routes in this response"
                description="The collector returned no route samples for this AS. Try a different AS number or retry later."
              />
            ) : (
              <div className="mt-5 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-ink-faint">
                    <tr>
                      <th scope="col" className="p-2">Prefix</th>
                      <th scope="col" className="p-2">Origin AS</th>
                      <th scope="col" className="p-2">Peer</th>
                      <th scope="col" className="p-2">Observed path</th>
                      <th scope="col" className="p-2"><span className="sr-only">Inspect</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.routes.map((route, index) => (
                      <tr
                        key={`${route.prefix}-${index}`}
                        className={cx(
                          'cursor-pointer border-t border-line transition-colors',
                          index === selectedRouteIndex ? 'bg-brand-500/5' : 'hover:bg-hover'
                        )}
                        onClick={() => setSelectedRouteIndex(index)}
                      >
                        <td className="p-2 font-mono">{route.prefix ?? '—'}</td>
                        <td className="p-2 font-mono">{route.originAs ? `AS${route.originAs}` : '—'}</td>
                        <td className="p-2 font-mono">{route.peer ?? '—'}</td>
                        <td className="max-w-lg break-all p-2 font-mono">{route.path.map((asn) => `AS${asn}`).join(' → ') || '—'}</td>
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            aria-pressed={index === selectedRouteIndex}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedRouteIndex(index);
                            }}
                            className="btn btn-ghost px-2 text-2xs"
                          >
                            {index === selectedRouteIndex ? 'Selected' : 'Inspect'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <a className="mt-3 inline-block text-xs text-brand-300 underline" href={snapshot.source.url} target="_blank" rel="noreferrer">
              {snapshot.source.name} documentation
            </a>
          </Panel>
        </>
      ) : (
        <Panel>
          <EmptyState
            title="No observation loaded"
            description="Submit an AS number to inspect RIPE RIS route observations. The legacy atlas and outage simulator remain fictional tabletop examples."
            icon={<Radio className="h-5 w-5" aria-hidden="true" />}
          />
        </Panel>
      )}
    </div>
  );
}
