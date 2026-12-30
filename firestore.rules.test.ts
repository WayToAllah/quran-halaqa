/**
 * Firestore rules tests — run against the real Firestore Emulator via
 * @firebase/rules-unit-testing, NOT against production. This is the
 * automated replacement for manually clicking through the RTDB Rules
 * Playground in Firebase Console.
 *
 * ⚠️ These tests download and run a JVM-based emulator binary from
 * storage.googleapis.com on first use. That domain is blocked in the
 * sandboxed environment these rules were authored in, so they could not be
 * executed there — this was verified directly (the download failed with a
 * 403/allowlist error) rather than assumed. They run correctly:
 *   - locally on any machine with normal internet access: `npm run test:rules`
 *   - in CI: see .github/workflows/ci.yml, which has unrestricted network
 * Do not treat this file as "tested" until one of those has actually run it.
 */
import { expect, afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  updateDoc,
  runTransaction,
  writeBatch,
  serverTimestamp,
  collection,
  getDocs,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-quran-halaqa-rules-test';
const MOSQUE_ID = 'altayseer';
const HALAQA_ID = 'main';
const ADMIN_UID = 'admin_1';
const OUTSIDER_UID = 'outsider_1';
const TOKEN = 'test-token-abc123';

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host: 'localhost',
      port: 8080,
    },
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  // Seed as a privileged (rules-bypassing) admin context: the mosque doc,
  // one member (ADMIN_UID), and one student — mirrors what a real deployment
  // looks like before any client rule is exercised.
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'mosques', MOSQUE_ID), { name: 'مسجد التيسير', createdAt: Date.now() });
    await setDoc(doc(db, 'mosques', MOSQUE_ID, 'members', ADMIN_UID), { role: 'admin' });
    await setDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID), {
      name: 'الحلقة الرئيسية',
      attendanceBadgeThreshold: 70,
    });
    await setDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID, 'students', 's_1'), {
      name: 'زيد احمد',
    });
    await setDoc(doc(db, 'publicStats', TOKEN), { name: 'زيد احمد', attendPct: 80 });
  });
});

describe('students/records — mosque membership required', () => {
  it('denies an unauthenticated client from reading students', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      getDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID, 'students', 's_1')),
    );
  });

  it('denies an unauthenticated client from writing students', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID, 'students', 's_evil'), {
        name: 'x',
      }),
    );
  });

  it('denies a signed-in user who is NOT a member of this mosque', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(
      getDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID, 'students', 's_1')),
    );
    await assertFails(
      setDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID, 'students', 's_1'), {
        name: 'مخترق',
      }),
    );
  });

  it('allows a mosque member to read and write students', async () => {
    const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertSucceeds(
      getDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID, 'students', 's_1')),
    );
    await assertSucceeds(
      setDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID, 'students', 's_2'), {
        name: 'طالب جديد',
      }),
    );
  });

  it('allows a mosque member to delete a student', async () => {
    const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertSucceeds(
      deleteDoc(doc(db, 'mosques', MOSQUE_ID, 'halaqat', HALAQA_ID, 'students', 's_1')),
    );
  });
});

describe('mosques/{id} and members/{uid} — no client writes ever', () => {
  it('denies any client (even a member) from writing the mosque document itself', async () => {
    const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertFails(setDoc(doc(db, 'mosques', MOSQUE_ID), { name: 'اسم مزوّر' }));
  });

  it('denies any client from writing a membership doc (self-granting access)', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(
      setDoc(doc(db, 'mosques', MOSQUE_ID, 'members', OUTSIDER_UID), { role: 'owner' }),
    );
  });
});

describe('publicStats/{token} — public get, no list, member-only write (transitional)', () => {
  it('allows an unauthenticated read of a single known token', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(db, 'publicStats', TOKEN)));
  });

  it('denies an UNauthenticated client (a parent) from writing publicStats', async () => {
    const dbAnon = testEnv.unauthenticatedContext().firestore();
    await assertFails(setDoc(doc(dbAnon, 'publicStats', TOKEN), { name: 'مزوّر' }));
  });

  it('denies an ANONYMOUS-provider signed-in user from writing publicStats', async () => {
    // The real attack vector: Anonymous auth is enabled on this project (the
    // production parent-form.html uses it), so anyone can signInAnonymously()
    // and pass a bare `request.auth != null` check. Membership must be what
    // gates the write, not mere sign-in.
    const dbAnonAuth = testEnv
      .authenticatedContext('anon_visitor_1', { firebase: { sign_in_provider: 'anonymous' } })
      .firestore();
    await assertFails(
      setDoc(doc(dbAnonAuth, 'publicStats', TOKEN), { name: 'مزوّر', attendPct: 0 }),
    );
  });

  it('denies a signed-in NON-member (e.g. self-registered email account) from writing publicStats', async () => {
    const dbOutsider = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(setDoc(doc(dbOutsider, 'publicStats', TOKEN), { name: 'مزوّر' }));
  });

  it('allows a mosque MEMBER to write publicStats (transitional — moves to Cloud Function in Phase 5)', async () => {
    const dbAdmin = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertSucceeds(
      setDoc(doc(dbAdmin, 'publicStats', TOKEN), {
        name: 'زيد احمد',
        attendPct: 80,
        mosqueId: MOSQUE_ID,
      }),
    );
  });
});

// A second mosque, created by its own teacher. Each publicStats doc now says
// which mosque published it (`mosqueId`); the write is checked against THAT
// mosque's members — it used to be hardcoded to altayseer, so a new mosque's
// parent pages could never be published.
describe('publicStats/{token} — every mosque publishes its own parents’ pages', () => {
  const OTHER = 'm_other';
  const OTHER_UID = 'teacher_other';
  const NEW_TOKEN = 'token-of-other-mosque';

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'mosques', OTHER), { id: OTHER, name: 'مسجد آخر', ownerUid: OTHER_UID });
      await setDoc(doc(db, 'mosques', OTHER, 'members', OTHER_UID), { role: 'owner' });
    });
  });

  it('lets a member of the new mosque publish a page stamped with its own mosque', async () => {
    const db = testEnv.authenticatedContext(OTHER_UID).firestore();
    await assertSucceeds(setDoc(doc(db, 'publicStats', NEW_TOKEN), { name: 'ط', mosqueId: OTHER }));
    // …and republish it later.
    await assertSucceeds(
      setDoc(doc(db, 'publicStats', NEW_TOKEN), { name: 'ط', attendPct: 90, mosqueId: OTHER }),
    );
  });

  it('refuses a page with no mosqueId, or one stamped with a mosque the writer is not in', async () => {
    const db = testEnv.authenticatedContext(OTHER_UID).firestore();
    await assertFails(setDoc(doc(db, 'publicStats', NEW_TOKEN), { name: 'ط' }));
    await assertFails(
      setDoc(doc(db, 'publicStats', NEW_TOKEN), { name: 'ط', mosqueId: MOSQUE_ID }),
    );
  });

  it("does not let another mosque's member overwrite or take over an existing page", async () => {
    // TOKEN is an altayseer page written before mosqueId existed.
    const other = testEnv.authenticatedContext(OTHER_UID).firestore();
    await assertFails(setDoc(doc(other, 'publicStats', TOKEN), { name: 'مزوّر', mosqueId: OTHER }));
    await assertFails(deleteDoc(doc(other, 'publicStats', TOKEN)));

    // And altayseer can't take over the new mosque's page either.
    const dbOther = testEnv.authenticatedContext(OTHER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(dbOther, 'publicStats', NEW_TOKEN), { name: 'ط', mosqueId: OTHER }),
    );
    const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertFails(
      setDoc(doc(admin, 'publicStats', NEW_TOKEN), { name: 'مزوّر', mosqueId: MOSQUE_ID }),
    );
  });

  it('treats an old page without mosqueId as altayseer’s: its members can still update and delete it', async () => {
    const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertSucceeds(
      setDoc(doc(admin, 'publicStats', TOKEN), { name: 'زيد احمد', mosqueId: MOSQUE_ID }),
    );
    await assertSucceeds(deleteDoc(doc(admin, 'publicStats', TOKEN)));
  });

  it('allows a member to delete a page that was never published (no-op)', async () => {
    const db = testEnv.authenticatedContext(OTHER_UID).firestore();
    await assertSucceeds(deleteDoc(doc(db, 'publicStats', 'never-published')));
  });
});

describe('users/{uid} — private lookup index, owner-only, shape-pinned', () => {
  it('denies an anonymous visitor', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'users', ADMIN_UID)));
  });

  it("denies reading someone else's index", async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(getDoc(doc(db, 'users', ADMIN_UID)));
  });

  it("denies writing someone else's index", async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(setDoc(doc(db, 'users', ADMIN_UID), { mosqueIds: [MOSQUE_ID] }));
  });

  it('allows an account to read and write its own', async () => {
    const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertSucceeds(setDoc(doc(db, 'users', ADMIN_UID), { mosqueIds: [MOSQUE_ID] }));
    await assertSucceeds(getDoc(doc(db, 'users', ADMIN_UID)));
  });

  // Listing a mosque here is not membership: the mosque read still fails.
  it('does not turn a forged entry into access', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertSucceeds(setDoc(doc(db, 'users', OUTSIDER_UID), { mosqueIds: [MOSQUE_ID] }));
    await assertFails(getDoc(doc(db, 'mosques', MOSQUE_ID)));
  });

  it('refuses to be used as free storage', async () => {
    const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertFails(
      setDoc(doc(db, 'users', ADMIN_UID), { mosqueIds: [MOSQUE_ID], payload: 'x'.repeat(1000) }),
    );
    await assertFails(setDoc(doc(db, 'users', ADMIN_UID), { mosqueIds: 'altayseer' }));
  });

  it('refuses a list long enough to fan out into hundreds of reads', async () => {
    const db = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const tooMany = Array.from({ length: 51 }, (_, i) => `m${i}`);
    await assertFails(setDoc(doc(db, 'users', ADMIN_UID), { mosqueIds: tooMany }));
  });
});

describe('mosque creation from inside the app', () => {
  const NEW_ID = 'new_mosque';
  const good = (uid: string) => ({ id: NEW_ID, name: 'مسجد النور', createdAt: 1, ownerUid: uid });

  it('lets a real signed-in user create a mosque they own', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertSucceeds(setDoc(doc(db, 'mosques', NEW_ID), good(OUTSIDER_UID)));
  });

  // Anonymous auth is on for the parent page. Without this guard, every visitor
  // holding a child link could stand up mosques.
  it('denies an anonymous visitor', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(setDoc(doc(db, 'mosques', NEW_ID), good('anyone')));
  });

  it('denies naming someone else as owner', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(setDoc(doc(db, 'mosques', NEW_ID), good(ADMIN_UID)));
  });

  it('denies an id that disagrees with the path', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(
      setDoc(doc(db, 'mosques', NEW_ID), { ...good(OUTSIDER_UID), id: 'somewhere_else' }),
    );
  });

  it('denies extra fields and unusable names', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(setDoc(doc(db, 'mosques', NEW_ID), { ...good(OUTSIDER_UID), secret: 'x' }));
    await assertFails(setDoc(doc(db, 'mosques', NEW_ID), { ...good(OUTSIDER_UID), name: '' }));
    await assertFails(
      setDoc(doc(db, 'mosques', NEW_ID), { ...good(OUTSIDER_UID), name: 'ح'.repeat(81) }),
    );
  });

  it('does not let creating a mosque touch an existing one', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(setDoc(doc(db, 'mosques', MOSQUE_ID), good(OUTSIDER_UID)));
  });

  it('never allows deleting a mosque, even by its owner', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertSucceeds(setDoc(doc(db, 'mosques', NEW_ID), good(OUTSIDER_UID)));
    await assertFails(deleteDoc(doc(db, 'mosques', NEW_ID)));
  });
});

describe('membership is granted by the mosque owner', () => {
  const NEW_ID = 'owned_mosque';

  async function createOwned(uid: string) {
    const db = testEnv.authenticatedContext(uid).firestore();
    await assertSucceeds(
      setDoc(doc(db, 'mosques', NEW_ID), { id: NEW_ID, name: 'مسجد', createdAt: 1, ownerUid: uid }),
    );
    return db;
  }

  // The bootstrap that replaces the Admin SDK script: the mosque authorises
  // the membership write that follows it.
  it('lets the owner write their own membership right after creating', async () => {
    const db = await createOwned(OUTSIDER_UID);
    await assertSucceeds(
      setDoc(doc(db, 'mosques', NEW_ID, 'members', OUTSIDER_UID), { role: 'owner' }),
    );
    await assertSucceeds(getDoc(doc(db, 'mosques', NEW_ID)));
  });

  it('lets the owner invite another teacher', async () => {
    const db = await createOwned(OUTSIDER_UID);
    await assertSucceeds(
      setDoc(doc(db, 'mosques', NEW_ID, 'members', ADMIN_UID), { role: 'admin' }),
    );
  });

  it('denies a non-owner granting themselves membership', async () => {
    await createOwned(OUTSIDER_UID);
    const other = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertFails(
      setDoc(doc(other, 'mosques', NEW_ID, 'members', ADMIN_UID), { role: 'owner' }),
    );
  });

  it('denies membership documents carrying anything but a known role', async () => {
    const db = await createOwned(OUTSIDER_UID);
    await assertFails(
      setDoc(doc(db, 'mosques', NEW_ID, 'members', OUTSIDER_UID), { role: 'owner', extra: 1 }),
    );
    await assertFails(
      setDoc(doc(db, 'mosques', NEW_ID, 'members', OUTSIDER_UID), { role: 'superadmin' }),
    );
  });

  it('still denies granting membership in a mosque nobody owns from the client', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(
      setDoc(doc(db, 'mosques', MOSQUE_ID, 'members', OUTSIDER_UID), { role: 'owner' }),
    );
  });
});

// Renaming a mosque or halaqa and adding a halaqa from the switcher. The app
// sends updateDoc({ name }) for a rename and a plain setDoc for a new halaqa.
describe('names — rename a mosque or halaqa, add a halaqa', () => {
  const M = 'm_named';
  const OWNER = 'owner_named';
  const MEMBER = 'member_named';

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'mosques', M), { id: M, name: 'مسجد', createdAt: 1, ownerUid: OWNER });
      await setDoc(doc(db, 'mosques', M, 'members', OWNER), { role: 'owner' });
      await setDoc(doc(db, 'mosques', M, 'members', MEMBER), { role: 'admin' });
      await setDoc(doc(db, 'mosques', M, 'halaqat', 'h1'), {
        name: 'الحلقة الرئيسية',
        attendanceBadgeThreshold: 70,
      });
    });
  });

  it('lets the owner rename the mosque', async () => {
    const db = testEnv.authenticatedContext(OWNER).firestore();
    await assertSucceeds(updateDoc(doc(db, 'mosques', M), { name: 'مسجد النور' }));
  });

  it('does not let a non-owner member rename the mosque', async () => {
    const db = testEnv.authenticatedContext(MEMBER).firestore();
    await assertFails(updateDoc(doc(db, 'mosques', M), { name: 'مسجد آخر' }));
  });

  it('refuses a blank mosque name', async () => {
    const db = testEnv.authenticatedContext(OWNER).firestore();
    await assertFails(updateDoc(doc(db, 'mosques', M), { name: '' }));
  });

  it('lets any member rename a halaqa and add one', async () => {
    const db = testEnv.authenticatedContext(MEMBER).firestore();
    await assertSucceeds(updateDoc(doc(db, 'mosques', M, 'halaqat', 'h1'), { name: 'حلقة الفجر' }));
    await assertSucceeds(
      setDoc(doc(db, 'mosques', M, 'halaqat', 'h2'), {
        name: 'حلقة البنات',
        attendanceBadgeThreshold: 70,
      }),
    );
  });

  it('does not let an outsider rename or add a halaqa', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(updateDoc(doc(db, 'mosques', M, 'halaqat', 'h1'), { name: 'x' }));
    await assertFails(setDoc(doc(db, 'mosques', M, 'halaqat', 'h3'), { name: 'x' }));
  });
});

describe('Scoped teacher invitation', () => {
  const token = '12345678-1234-1234-1234-123456789abc';
  const base = 'mosques/altayseer';
  const invite = base + '/invites/' + token;
  const ticket = {
    issuer: ADMIN_UID,
    role: 'teacher',
    halaqaIds: ['main'],
    created: serverTimestamp(),
  };
  function accept(uid: string, ids = ['main'], role = 'teacher') {
    const email = uid + '@example.com';
    const db = testEnv.authenticatedContext(uid, { email }).firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, base + '/members/' + uid), { role, halaqaIds: ids, email, invite: token });
    batch.delete(doc(db, invite));
    batch.set(doc(db, 'users', uid), { mosqueIds: [MOSQUE_ID] });
    return batch.commit();
  }
  it('enforces the exact invitation, single use, revocation and scope', async () => {
    const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
    const teacher = testEnv
      .authenticatedContext('teacher', { email: 'teacher@example.com' })
      .firestore();
    await assertFails(setDoc(doc(teacher, invite), ticket));
    await assertSucceeds(setDoc(doc(admin, invite), ticket));
    await assertFails(accept('teacher', ['main', 'other']));
    await assertFails(accept('teacher', ['main'], 'admin'));
    await assertFails(
      setDoc(doc(teacher, base + '/members/teacher'), {
        role: 'teacher',
        halaqaIds: ['main'],
        email: 'teacher@example.com',
        invite: token,
      }),
    );
    await assertSucceeds(accept('teacher'));
    await assertFails(accept('second'));
    await assertSucceeds(getDoc(doc(teacher, base + '/halaqat/main')));
    await assertFails(getDocs(collection(teacher, base + '/halaqat')));
    await assertFails(getDocs(collection(teacher, base + '/members')));
    await assertFails(setDoc(doc(teacher, base + '/halaqat/main'), { name: 'changed' }));
    for (const sub of ['students', 'records']) {
      await assertSucceeds(
        setDoc(doc(teacher, base + '/halaqat/main/' + sub + '/one'), { name: 'test' }),
      );
      await assertFails(getDoc(doc(teacher, base + '/halaqat/other/' + sub + '/one')));
      await assertFails(
        setDoc(doc(teacher, base + '/halaqat/other/' + sub + '/one'), { name: 'test' }),
      );
    }
    await assertFails(
      setDoc(doc(teacher, 'publicStats', TOKEN), { mosqueId: MOSQUE_ID, halaqaId: 'main' }),
    );
    await assertSucceeds(
      setDoc(doc(teacher, 'publicStats', 'newtoken'), { mosqueId: MOSQUE_ID, halaqaId: 'main' }),
    );
    await assertFails(
      setDoc(doc(teacher, 'publicStats', 'newtoken'), { mosqueId: MOSQUE_ID, halaqaId: 'other' }),
    );
    await testEnv.withSecurityRulesDisabled((c) =>
      setDoc(doc(c.firestore(), base + '/members/legacyOwner'), { role: 'owner' }),
    );
    const owner = testEnv.authenticatedContext('legacyOwner').firestore();
    await assertFails(updateDoc(doc(admin, base + '/members/teacher'), { halaqaIds: ['other'] }));
    await assertSucceeds(
      updateDoc(doc(owner, base + '/members/teacher'), { halaqaIds: ['other'] }),
    );
    await assertFails(getDoc(doc(teacher, base + '/halaqat/main')));
    await assertSucceeds(getDoc(doc(teacher, base + '/halaqat/other')));
    await assertSucceeds(deleteDoc(doc(owner, base + '/members/teacher')));
    await assertFails(getDoc(doc(teacher, base + '/halaqat/other')));
    await assertFails(getDoc(doc(teacher, base + '/halaqat/main')));
  });
  it('only the owner issues manager invitations', async () => {
    const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
    await assertFails(setDoc(doc(admin, invite), { ...ticket, role: 'admin' }));
    await testEnv.withSecurityRulesDisabled((c) =>
      setDoc(doc(c.firestore(), base + '/members/legacyOwner'), { role: 'owner' }),
    );
    const owner = testEnv.authenticatedContext('legacyOwner').firestore();
    await assertSucceeds(
      setDoc(doc(owner, invite), { ...ticket, issuer: 'legacyOwner', role: 'admin' }),
    );
    await assertSucceeds(accept('newAdmin', ['main'], 'admin'));
    const manager = testEnv.authenticatedContext('newAdmin').firestore();
    await assertSucceeds(getDocs(collection(manager, base + '/halaqat')));
  });
  it('rejects expired invitations', async () => {
    await testEnv.withSecurityRulesDisabled((c) =>
      setDoc(doc(c.firestore(), invite), { ...ticket, created: new Date(0) }),
    );
    await assertFails(accept('teacher'));
  });
});

it('rolls back both deletes on a legacy page denial and deletes both after backfill', async () => {
  const base = 'mosques/altayseer';
  const studentPath = base + '/halaqat/main/students/s_1';
  const admin = testEnv.authenticatedContext(ADMIN_UID).firestore();
  await testEnv.withSecurityRulesDisabled((context) =>
    setDoc(doc(context.firestore(), base + '/members/teacher'), {
      role: 'teacher',
      halaqaIds: ['main'],
    }),
  );
  await updateDoc(doc(admin, studentPath), { parentToken: TOKEN });
  const teacher = testEnv.authenticatedContext('teacher').firestore();
  const remove = () =>
    runTransaction(teacher, async (tx) => {
      const student = doc(teacher, studentPath);
      const page = doc(teacher, 'publicStats', (await tx.get(student)).data()!.parentToken);
      await tx.get(page);
      tx.delete(page);
      tx.delete(student);
    });
  await assertFails(remove());
  expect((await getDoc(doc(admin, studentPath))).exists()).toBe(true);
  expect((await getDoc(doc(admin, 'publicStats', TOKEN))).exists()).toBe(true);
  await updateDoc(doc(admin, 'publicStats', TOKEN), { mosqueId: MOSQUE_ID, halaqaId: HALAQA_ID });
  await assertSucceeds(remove());
  expect((await getDoc(doc(admin, studentPath))).exists()).toBe(false);
  expect((await getDoc(doc(admin, 'publicStats', TOKEN))).exists()).toBe(false);
});
