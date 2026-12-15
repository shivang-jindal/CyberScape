import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { WorkspaceStore } from '../src/store/workspaceStore.js';

describe('workspace disk persistence', () => {
  it('reloads projects and scenario reports from the configured file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cyberscape-workspace-'));
    const file = join(directory, 'workspace.json');
    try {
      const first = new WorkspaceStore(file, false);
      const project = await first.create({ name: 'Persistence check', seed: 'seed-17', notes: 'Keep the study context.' });
      await first.addRun(project.id, 'Scenario report', { seed: project.seed, impactScore: 31 });
      const second = new WorkspaceStore(file, false);
      const loaded = await second.list();
      expect(loaded).toHaveLength(1);
      expect(loaded[0]).toMatchObject({ name: project.name, seed: project.seed, notes: project.notes });
      expect(loaded[0]?.runs[0]?.result).toEqual({ seed: 'seed-17', impactScore: 31 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('updates a study, removes a run, and throws typed errors', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cyberscape-workspace-'));
    const file = join(directory, 'workspace.json');
    try {
      const store = new WorkspaceStore(file, false);
      const project = await store.create({ name: 'Original name', seed: 'seed-1', notes: 'first assumption' });
      const withRun = await store.addRun(project.id, 'Cable cut', { impactScore: 42 });
      const runId = withRun.runs[0]?.id;
      expect(runId).toBeTruthy();

      const updated = await store.update(project.id, { name: 'Renamed study', notes: 'revised assumption' });
      expect(updated).toMatchObject({ name: 'Renamed study', seed: 'seed-1', notes: 'revised assumption' });

      const reloaded = await new WorkspaceStore(file, false).get(project.id);
      expect(reloaded).toMatchObject({ name: 'Renamed study', notes: 'revised assumption' });
      expect(reloaded.runs).toHaveLength(1);

      await store.removeRun(project.id, runId ?? '');
      expect((await store.get(project.id)).runs).toHaveLength(0);

      await expect(store.get('missing-project')).rejects.toMatchObject({ statusCode: 404, code: 'PROJECT_NOT_FOUND' });
      await expect(store.update('missing-project', { name: 'x' })).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });
      await expect(store.removeRun(project.id, 'missing-run')).rejects.toMatchObject({ statusCode: 404, code: 'RUN_NOT_FOUND' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
