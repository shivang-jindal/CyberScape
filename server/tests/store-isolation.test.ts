import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { AuthStore } from '../src/store/authStore.js';
import { WorkspaceStore } from '../src/store/workspaceStore.js';

describe('store isolation', () => {
  it('does not resurrect users or sessions after the auth file disappears', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cyberscape-auth-'));
    const file = join(directory, 'auth.json');
    try {
      const store = new AuthStore(file, false);
      const user = await store.upsertUser({ email: 'operator@example.com', displayName: 'Operator' });
      await store.createSession({
        userId: user.id,
        tokenHash: 'hash-1',
        userAgent: null,
        ipAddress: null,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString()
      });
      await rm(file, { force: true });

      const reopened = new AuthStore(file, false);
      expect(await reopened.findUserById(user.id)).toBeNull();
      expect(await reopened.findSessionByTokenHash('hash-1')).toBeNull();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('does not resurrect projects after the workspace file disappears', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cyberscape-workspace-'));
    const file = join(directory, 'workspace.json');
    try {
      const store = new WorkspaceStore(file, false);
      await store.create({ name: 'Transient plan', seed: 'seed-1', notes: '' });
      await rm(file, { force: true });

      const reopened = new WorkspaceStore(file, false);
      expect(await reopened.list()).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
