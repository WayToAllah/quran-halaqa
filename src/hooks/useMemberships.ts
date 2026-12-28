import { useCallback, useEffect, useState } from 'preact/hooks';
import { DEFAULT_TENANT } from '../config';
import { getUserMosqueIds } from '../data/users.repo';
import { getMembership, getHalaqa, getMosque, listHalaqat } from '../data/mosques.repo';
import { buildTenantOptions, type MosqueEntry, type TenantOption } from '../domain/memberships';
import type { Halaqa } from '../types';
import { isValidTenantId, type Tenant } from '../domain/tenant';

/**
 * The mosques + halaqat this account can choose between — the input the mosque
 * switcher will render.
 *
 * Two failure modes are handled rather than surfaced, both on purpose:
 *
 *  - A mosque named in the index that the rules refuse to read is dropped, not
 *    an error. The index is a hint, not a permission (domain/memberships.ts),
 *    so a forged or stale entry must degrade to "not offered".
 *  - Existing members of the original mosque can predate the index. Include
 *    that mosque and the current one as candidates; Firestore still checks access.
 */
export function useMemberships(uid: string | null, current: Tenant) {
  const [options, setOptions] = useState<TenantOption[]>([]);
  const [loading, setLoading] = useState(false);
  // Bumped after a rename or a new halaqa, so the list re-reads the names.
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!uid) {
      setOptions([]);
      setLoading(false);
      return;
    }
    let alive = true;
    // A reload after a rename keeps the current list on screen meanwhile —
    // flipping to loading would unmount the switcher under the teacher.
    if (version === 0) setLoading(true);

    void (async () => {
      let ids: string[] = [];
      try {
        ids = await getUserMosqueIds(uid);
      } catch (err) {
        // Offline, or no index yet. The fallback below still gives the teacher
        // the mosque they are already in.
        console.warn('membership index unavailable:', err);
      }
      const mosqueIds = new Set([current.mosqueId, ...ids, DEFAULT_TENANT.mosqueId]);

      const entries: MosqueEntry[] = await Promise.all(
        Array.from(mosqueIds, async (mosqueId) => {
          try {
            const membership = await getMembership(mosqueId, uid);
            if (!membership) return { mosqueId, mosque: null, halaqat: [] };
            const restricted = membership.role === 'teacher';
            const [mosque, halaqat] = await Promise.all([
              getMosque(mosqueId),
              restricted
                ? Promise.all(
                    (membership.halaqaIds ?? [])
                      .filter(isValidTenantId)
                      .map((id) => getHalaqa(mosqueId, id)),
                  ).then((rows) => rows.filter((h): h is Halaqa => !!h))
                : listHalaqat(mosqueId),
            ]);
            return { mosqueId, mosque, halaqat, restricted };
          } catch {
            return { mosqueId, mosque: null, halaqat: [] };
          }
        }),
      );

      if (!alive) return;
      setOptions(buildTenantOptions(entries));
      setLoading(false);
    })();

    return () => {
      alive = false;
    };
  }, [uid, current.mosqueId, version]);

  return { options, loading, reload };
}
