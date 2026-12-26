import { afterEach, expect, it, vi } from 'vitest';

const origin = 'http://127.0.0.1:5179';

function useDemo(mode = 'firebase-demo', url = origin) {
  vi.stubEnv('MODE', mode);
  vi.stubGlobal('window', { location: { origin: url } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('keeps parent links and REST reads inside the local demo project', async () => {
  useDemo();
  const { CHILD_STATS_BASE_URL } = await import('../config');
  const { fetchPublicStatsRest } = await import('./firestoreRest');
  const read = vi.fn(async () => new Response(null, { status: 404 }));
  await fetchPublicStatsRest('abc', { fetchImpl: read });
  expect(CHILD_STATS_BASE_URL).toBe(origin + import.meta.env.BASE_URL + 'child.html');
  expect(read).toHaveBeenCalledWith(
    'http://127.0.0.1:8189/v1/projects/demo-halaqa-v4/databases/(default)/documents/publicStats/abc',
  );
});

it('never reads, overwrites or clears regular browser membership and tenant caches', async () => {
  useDemo();
  const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
  vi.stubGlobal('localStorage', storage);
  const tenant = await import('./tenantStore');
  const member = await import('./membershipCache');
  tenant.rememberTenant({ mosqueId: 'altayseer', halaqaId: 'main' });
  member.rememberMembership('altayseer', 'uid', { role: 'owner' });
  expect(tenant.recallTenant()).toBeNull();
  expect(member.recallMembership('altayseer', 'uid')).toBeNull();
  tenant.forgetTenant();
  member.forgetMembership('altayseer', 'uid');
  for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled();
});

it('fails closed on a different origin or when regular dev uses the demo origin', async () => {
  useDemo('firebase-demo', 'https://example.org');
  await expect(import('./firebaseDemo')).rejects.toThrow('127.0.0.1:5179');
  vi.resetModules();
  useDemo('development');
  await expect(import('./firebaseDemo')).rejects.toThrow('127.0.0.1:5179');
});

it('refuses to run a production build in demo mode', async () => {
  useDemo();
  vi.stubEnv('DEV', false);
  await expect(import('./firebaseDemo')).rejects.toThrow('local development only');
});
