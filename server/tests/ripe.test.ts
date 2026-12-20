/**
 * RIPE RIS BGP snapshot mapping.
 *
 * The provider is stubbed at the `fetch` boundary: these tests describe what
 * the workbench reports for a given RIPE response, not the network.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchBgpState } from '../src/providers/ripe.js';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function stubRipe(bgpState: Array<Record<string, unknown>>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('as-overview')) {
        return jsonResponse({
          data: { resource: 'AS64500', holder: 'Example Network', announced: true, asn: { country: 'US', registry: 'arin' } },
        });
      }
      return jsonResponse({
        data: {
          resource: 'AS64500',
          query_time: '2026-01-01T00:00:00Z',
          nr_routes: bgpState.length,
          bgp_state: bgpState,
        },
      });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RIPE RIS BGP snapshot', () => {
  it('reports the number of routes it actually returned when the provider page is larger', async () => {
    stubRipe(
      Array.from({ length: 400 }, (_, index) => ({
        target_prefix: `10.${Math.floor(index / 250)}.${index % 250}.0/24`,
        path: [64500, 64501 + (index % 5), 64600],
        source_id: `peer-${index % 3}`,
      })),
    );

    const snapshot = await fetchBgpState('AS64500');
    expect(snapshot.routes).toHaveLength(250);
    expect(snapshot.sampledRoutes).toBe(250);
    expect(snapshot.routeCount).toBe(400);
    expect(snapshot.uniquePrefixes).toBe(400);
  });

  it('surfaces prefixes announced by more than one origin AS', async () => {
    stubRipe([
      { target_prefix: '203.0.113.0/24', path: [64500, 64600], source_id: 'peer-1' },
      { target_prefix: '203.0.113.0/24', path: [64500, 64601], source_id: 'peer-2' },
      { target_prefix: '198.51.100.0/24', path: [64500, 64600], source_id: 'peer-1' },
      { target_prefix: '198.51.100.0/24', path: [64500, 64600], source_id: 'peer-2' },
      { target_prefix: '192.0.2.0/24', path: [64500], source_id: 'peer-1' },
    ]);

    const snapshot = await fetchBgpState('AS64500');
    expect(snapshot.originDiversity.totalPrefixes).toBe(3);
    expect(snapshot.originDiversity.multiOriginPrefixes).toBe(1);
    expect(snapshot.originDiversity.examples).toEqual([
      { prefix: '203.0.113.0/24', origins: ['64600', '64601'] },
    ]);
  });

  it('ignores routes without a prefix or an origin when measuring origin diversity', async () => {
    stubRipe([
      { path: [64500, 64600], source_id: 'peer-1' },
      { target_prefix: '203.0.113.0/24', path: [], source_id: 'peer-1' },
      { target_prefix: '203.0.113.0/24', path: [64500, 64600], source_id: 'peer-2' },
    ]);

    const snapshot = await fetchBgpState('AS64500');
    expect(snapshot.originDiversity.totalPrefixes).toBe(1);
    expect(snapshot.originDiversity.multiOriginPrefixes).toBe(0);
    expect(snapshot.originDiversity.examples).toEqual([]);
  });
});
