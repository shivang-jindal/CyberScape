import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  FlaskConical,
  FolderPlus,
  Loader2,
  Pencil,
  Save,
  Trash2,
  X
} from 'lucide-react';

import type { SimulationResult } from '@cyberscape/shared';

import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api';
import { downloadJson, downloadText, timeAgo } from '../lib/format';
import { useToast } from '../components/Toast';
import { TimelineChart } from '../components/TimelineChart';
import { Gauge } from '../components/Gauge';
import { ErrorNote, EmptyState, Field, Panel, SectionHeading, Spinner } from '../components/ui';

type SavedRun = { id: string; scenario: string; result: unknown; createdAt: string };
type StudyProject = {
  id: string;
  name: string;
  seed: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  runs: SavedRun[];
};

function asSimulation(result: unknown): SimulationResult | null {
  if (typeof result !== 'object' || result === null) return null;
  const candidate = result as Partial<SimulationResult>;
  return typeof candidate.impactScore === 'number' && Array.isArray(candidate.timeline)
    ? (candidate as SimulationResult)
    : null;
}

interface BgpObservation {
  resource: string;
  routeCount: number;
  uniquePrefixes: number;
  fetchedAt: string;
}

function asBgpObservation(result: unknown): BgpObservation | null {
  if (typeof result !== 'object' || result === null) return null;
  const candidate = result as Record<string, unknown>;
  if (typeof candidate.resource !== 'string' || typeof candidate.routeCount !== 'number') return null;
  return {
    resource: candidate.resource,
    routeCount: candidate.routeCount,
    uniquePrefixes: typeof candidate.uniquePrefixes === 'number' ? candidate.uniquePrefixes : 0,
    fetchedAt: typeof candidate.fetchedAt === 'string' ? candidate.fetchedAt : ''
  };
}

function replayPath(result: SimulationResult): string {
  const params = new URLSearchParams({
    action: result.action,
    target: result.targetId,
    horizon: String(result.timeline[result.timeline.length - 1]?.hour ?? 24)
  });
  return `/simulator?${params.toString()}`;
}

function RunDetail({ result }: { result: unknown }) {
  const simulation = asSimulation(result);
  const bgp = asBgpObservation(result);

  if (simulation) {
    const last = simulation.timeline[simulation.timeline.length - 1];
    return (
      <div className="mt-2 space-y-3 rounded-lg border border-line bg-surface-sunken/60 p-3">
        <div className="flex flex-wrap items-center gap-3">
          <Gauge
            value={simulation.impactScore}
            label="impact"
            size={82}
            tone={
              simulation.impactScore >= 70
                ? 'var(--color-danger)'
                : simulation.impactScore >= 45
                  ? 'var(--color-caution)'
                  : 'var(--color-positive)'
            }
          />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-semibold text-ink">
              {simulation.actionLabel} on {simulation.targetName}
            </p>
            <p className="text-2xs text-ink-muted">
              Seed <span className="font-mono">{simulation.seed ?? 'target-derived'}</span> · {simulation.timeline.length}{' '}
              checkpoints · {last?.hour ?? 0}h horizon
            </p>
            <div className="flex flex-wrap gap-1.5">
              <span className="chip">{simulation.affected.length} affected</span>
              <span className="chip">availability {last?.availability ?? 0}%</span>
              <span className="chip">load {last?.load ?? 0}%</span>
              <span className="chip">risk {last?.risk ?? 0}%</span>
            </div>
          </div>
        </div>
        <TimelineChart points={simulation.timeline} />
        {simulation.recommendations.length > 0 ? (
          <div>
            <p className="text-3xs font-semibold uppercase tracking-[0.14em] text-ink-faint">Recommended actions</p>
            <ol className="mt-1 space-y-1">
              {simulation.recommendations.map((recommendation, index) => (
                <li key={recommendation} className="text-2xs leading-relaxed text-ink-muted">
                  {index + 1}. {recommendation}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    );
  }

  if (bgp) {
    return (
      <div className="mt-2 grid gap-2 rounded-lg border border-line bg-surface-sunken/60 p-3 text-2xs text-ink-muted sm:grid-cols-3">
        <span>
          Resource <span className="block font-mono text-ink">{bgp.resource}</span>
        </span>
        <span>
          Routes reported <span className="block font-mono text-ink">{bgp.routeCount.toLocaleString()}</span>
        </span>
        <span>
          Distinct prefixes <span className="block font-mono text-ink">{bgp.uniquePrefixes.toLocaleString()}</span>
        </span>
        <span className="sm:col-span-3 text-ink-faint">Retrieved {bgp.fetchedAt ? new Date(bgp.fetchedAt).toLocaleString() : 'unknown'}</span>
      </div>
    );
  }

  return (
    <pre className="mt-2 max-h-64 overflow-auto rounded-lg border border-line bg-surface-sunken/60 p-3 text-3xs text-ink-muted">
      {JSON.stringify(result, null, 2)}
    </pre>
  );
}

export function WorkspacesPage() {
  const [name, setName] = useState('');
  const [seed, setSeed] = useState('');
  const [notes, setNotes] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editSeed, setEditSeed] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [expandedRun, setExpandedRun] = useState<string | null>(null);
  const [createAttempted, setCreateAttempted] = useState(false);
  const { addToast } = useToast();
  const client = useQueryClient();

  const nameError = createAttempted && !name.trim() ? 'Enter a study name.' : undefined;
  const seedError = createAttempted && !seed.trim() ? 'Enter a scenario seed.' : undefined;

  const projects = useQuery({
    queryKey: ['workspaces'],
    queryFn: () => apiGet<{ projects: StudyProject[] }>('/workspaces')
  });

  const create = useMutation({
    mutationFn: () => apiPost<{ project: StudyProject }>('/workspaces', { name, seed, notes }),
    onSuccess: () => {
      setName('');
      setSeed('');
      setNotes('');
      void client.invalidateQueries({ queryKey: ['workspaces'] });
      addToast({ type: 'success', title: 'Network study created' });
    }
  });

  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; seed?: string; notes?: string } }) =>
      apiPatch<{ project: StudyProject }>(`/workspaces/${encodeURIComponent(id)}`, patch),
    onSuccess: () => {
      setEditingId(null);
      void client.invalidateQueries({ queryKey: ['workspaces'] });
      addToast({ type: 'success', title: 'Study updated' });
    },
    onError: (error: Error) => addToast({ type: 'error', title: 'Could not update study', message: error.message })
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiDelete<never>(`/workspaces/${encodeURIComponent(id)}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['workspaces'] });
      addToast({ type: 'success', title: 'Network study deleted' });
    },
    onError: (error: Error) => addToast({ type: 'error', title: 'Could not delete study', message: error.message })
  });

  const removeRun = useMutation({
    mutationFn: ({ projectId, runId }: { projectId: string; runId: string }) =>
      apiDelete<{ project: StudyProject }>(`/workspaces/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['workspaces'] });
      addToast({ type: 'success', title: 'Saved run removed' });
    },
    onError: (error: Error) => addToast({ type: 'error', title: 'Could not remove run', message: error.message })
  });

  const report = useMutation({
    mutationFn: (project: StudyProject) =>
      apiGet<{ filename: string; markdown: string }>(`/workspaces/${encodeURIComponent(project.id)}/report`),
    onSuccess: (data) => {
      downloadText(data.filename, data.markdown);
      addToast({ type: 'success', title: 'Study report exported', message: `${data.filename} downloaded as Markdown.` });
    },
    onError: (error: Error) => addToast({ type: 'error', title: 'Could not export report', message: error.message })
  });

  function startEditing(project: StudyProject) {
    setEditingId(project.id);
    setEditName(project.name);
    setEditSeed(project.seed);
    setEditNotes(project.notes);
  }

  return (
    <div className="space-y-5">
      <SectionHeading
        eyebrow="resilience tabletop"
        title="Network studies"
        description="Save a network scenario seed, the infrastructure question, and repeatable outage or routing exercises. Synthetic topology outputs are for planning and tabletop use; they are not live Internet telemetry."
        actions={
          <Link className="btn text-xs" to="/simulator">
            Open simulator <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        }
      />

      <Panel
        title="Create network study"
        description="Name the question you want to investigate. Its seed will be used to reproduce each saved scenario."
      >
        <form
          noValidate
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || !seed.trim()) {
              setCreateAttempted(true);
              return;
            }
            create.mutate();
          }}
        >
          <Field
            label="Study name"
            htmlFor="study-name"
            required
            hint="A clear question or location, up to 100 characters."
            error={nameError}
          >
            <input
              id="study-name"
              className="input"
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'study-name-error' : 'study-name-hint'}
              placeholder="A clear question or location"
            />
          </Field>
          <Field
            label="Scenario seed"
            htmlFor="study-seed"
            required
            hint="Used to reproduce every scenario saved to this study."
            error={seedError}
          >
            <input
              id="study-seed"
              className="input font-mono"
              required
              maxLength={120}
              value={seed}
              onChange={(event) => setSeed(event.target.value)}
              aria-invalid={Boolean(seedError)}
              aria-describedby={seedError ? 'study-seed-error' : 'study-seed-hint'}
              placeholder="A reproducible seed"
            />
          </Field>
          <Field label="Assumptions and notes" htmlFor="study-notes" className="md:col-span-2" hint="Scope, assumptions, or the decision this study supports (optional).">
            <textarea
              id="study-notes"
              className="textarea"
              maxLength={2000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Scope, assumptions, or decision to support"
            />
          </Field>
          <div className="md:col-span-2">
            <button className="btn btn-primary" disabled={create.isPending}>
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
              {create.isPending ? 'Creating…' : 'Create study'}
            </button>
            {create.isError ? (
              <div className="mt-3">
                <ErrorNote message={(create.error as Error).message} onRetry={() => create.mutate()} />
              </div>
            ) : null}
          </div>
        </form>
      </Panel>

      {projects.isPending ? (
        <Panel>
          <Spinner label="Loading saved studies…" />
        </Panel>
      ) : projects.isError ? (
        <ErrorNote message={(projects.error as Error).message} onRetry={() => void projects.refetch()} />
      ) : projects.data?.projects.length ? (
        <div className="space-y-3">
          {projects.data.projects.map((project) => (
            <Panel
              key={project.id}
              title={project.name}
              description={`Seed: ${project.seed} · updated ${timeAgo(project.updatedAt)} · ${project.runs.length} saved ${
                project.runs.length === 1 ? 'run' : 'runs'
              }`}
              actions={
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="btn btn-ghost px-2"
                    aria-label={`Edit ${project.name}`}
                    aria-expanded={editingId === project.id}
                    title="Edit study name, seed, or assumptions"
                    onClick={() => (editingId === project.id ? setEditingId(null) : startEditing(project))}
                  >
                    {editingId === project.id ? <X className="h-4 w-4" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost px-2"
                    aria-label={`Export ${project.name} report`}
                    title="Export the study as a Markdown report"
                    disabled={report.isPending}
                    onClick={() => report.mutate(project)}
                  >
                    {report.isPending && report.variables?.id === project.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <FileText className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    className="btn btn-ghost px-2"
                    aria-label={`Delete ${project.name}`}
                    title="Delete study and its saved runs"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete “${project.name}” and all saved runs?`)) remove.mutate(project.id);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              }
            >
              {editingId === project.id ? (
                <form
                  className="grid gap-3 md:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    update.mutate({
                      id: project.id,
                      patch: { name: editName, seed: editSeed, notes: editNotes }
                    });
                  }}
                >
                  <Field label="Study name" htmlFor={`edit-name-${project.id}`} required>
                    <input
                      id={`edit-name-${project.id}`}
                      className="input"
                      required
                      maxLength={100}
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                    />
                  </Field>
                  <Field label="Scenario seed" htmlFor={`edit-seed-${project.id}`} required>
                    <input
                      id={`edit-seed-${project.id}`}
                      className="input font-mono"
                      required
                      maxLength={120}
                      value={editSeed}
                      onChange={(event) => setEditSeed(event.target.value)}
                    />
                  </Field>
                  <Field label="Assumptions and notes" htmlFor={`edit-notes-${project.id}`} className="md:col-span-2">
                    <textarea
                      id={`edit-notes-${project.id}`}
                      className="textarea"
                      maxLength={2000}
                      value={editNotes}
                      onChange={(event) => setEditNotes(event.target.value)}
                    />
                  </Field>
                  {update.isError ? (
                    <div className="md:col-span-2">
                      <ErrorNote message={(update.error as Error).message} onRetry={() => update.mutate({ id: project.id, patch: { name: editName, seed: editSeed, notes: editNotes } })} />
                    </div>
                  ) : null}
                  <div className="flex gap-2 md:col-span-2">
                    <button className="btn btn-primary" disabled={update.isPending}>
                      <Save className="h-4 w-4" aria-hidden="true" />
                      {update.isPending ? 'Saving…' : 'Save changes'}
                    </button>
                    <button type="button" className="btn" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  {project.notes ? <p className="mb-3 text-sm text-ink-muted">{project.notes}</p> : null}
                  {project.runs.length ? (
                    <ul className="space-y-2">
                      {project.runs.map((run) => {
                        const simulation = asSimulation(run.result);
                        const bgp = asBgpObservation(run.result);
                        const expanded = expandedRun === run.id;
                        return (
                          <li key={run.id} className="rounded-lg border border-line bg-surface-sunken/50 px-3 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setExpandedRun(expanded ? null : run.id)}
                                aria-expanded={expanded}
                                className="min-w-0 flex-1 text-left"
                              >
                                <span className="block truncate text-sm text-ink">
                                  {run.scenario}
                                  <span className="ml-2 text-xs text-ink-faint">{timeAgo(run.createdAt)}</span>
                                </span>
                                <span className="block text-3xs text-ink-faint">
                                  {simulation
                                    ? `Impact ${simulation.impactScore}/100 · ${simulation.targetName}`
                                    : bgp
                                      ? `${bgp.resource} · ${bgp.routeCount.toLocaleString()} routes observed`
                                      : 'Saved report'}
                                </span>
                              </button>
                              <div className="flex items-center gap-1">
                                {simulation ? (
                                  <Link
                                    to={replayPath(simulation)}
                                    className="btn btn-ghost px-2"
                                    aria-label={`Replay ${run.scenario}`}
                                    title="Replay this scenario in the simulator"
                                  >
                                    <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                                  </Link>
                                ) : null}
                                <button
                                  type="button"
                                  className="btn btn-ghost px-2"
                                  aria-label={`Export ${run.scenario}`}
                                  title="Export this run as JSON"
                                  onClick={() => downloadJson(`study-run-${run.id}.json`, run.result)}
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost px-2"
                                  aria-label={`Remove ${run.scenario}`}
                                  title="Remove this run from the study"
                                  disabled={removeRun.isPending}
                                  onClick={() => {
                                    if (window.confirm(`Remove “${run.scenario}” from this study? This cannot be undone.`)) {
                                      removeRun.mutate({ projectId: project.id, runId: run.id });
                                    }
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost px-2"
                                  aria-label={expanded ? 'Collapse run' : 'Expand run'}
                                  aria-expanded={expanded}
                                  onClick={() => setExpandedRun(expanded ? null : run.id)}
                                >
                                  {expanded ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                                </button>
                              </div>
                            </div>
                            {expanded ? <RunDetail result={run.result} /> : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-ink-faint">
                      No outage exercises saved yet. Choose this study in the simulator after running a scenario.
                    </p>
                  )}
                </>
              )}
            </Panel>
          ))}
        </div>
      ) : (
        <Panel>
          <EmptyState
            title="No network studies yet"
            description="Create a study to preserve its seed, assumptions, and every scenario you run against it."
            icon={<FolderPlus className="h-5 w-5" aria-hidden="true" />}
            action={
              <button
                type="button"
                className="btn btn-primary text-xs"
                onClick={() => document.getElementById('study-name')?.focus()}
              >
                Create your first study
              </button>
            }
          />
        </Panel>
      )}
    </div>
  );
}
