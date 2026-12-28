import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import type { MosqueMember } from '../types';
import { isValidTenantId } from '../domain/tenant';
import type { TenantOption } from '../domain/memberships';

export interface Ticket {
  role: 'teacher' | 'admin';
  mosqueName: string;
  halaqaIds: string[];
  names: string[];
  issuer: string;
}
export function invitationLocation() {
  const q = new URLSearchParams(location.hash.slice(1));
  const mosque = q.get('mosque'),
    token = q.get('invite');
  return isValidTenantId(mosque) && token && /^[a-f0-9-]{36}$/.test(token)
    ? { mosque, token }
    : null;
}
const ticketRef = (m: string, t: string) => doc(db, 'mosques', m, 'invites', t);
const memberRef = (m: string, u: string) => doc(db, 'mosques', m, 'members', u);
export async function createInvitation(
  issuer: string,
  role: Ticket['role'],
  options: TenantOption[],
) {
  const token = crypto.randomUUID();
  const { mosqueId: mosque, mosqueName } = options[0];
  const data: Ticket = {
    issuer,
    role,
    mosqueName,
    halaqaIds: options.map((o) => o.halaqaId),
    names: options.map((o) => o.halaqaName),
  };
  await setDoc(ticketRef(mosque, token), { ...data, created: serverTimestamp() });
  return location.origin + location.pathname + '#' + new URLSearchParams({ mosque, invite: token });
}
export async function readInvitation(m: string, t: string) {
  const data = (await getDocFromServer(ticketRef(m, t))).data() as Ticket | undefined;
  if (
    !data ||
    !Array.isArray(data.names) ||
    !data.halaqaIds?.length ||
    !data.halaqaIds.every(isValidTenantId)
  )
    throw Error('Invalid invitation');
  return data;
}
export async function join(m: string, t: string, data: Ticket, uid: string, email: string) {
  const batch = writeBatch(db);
  batch.set(memberRef(m, uid), { invite: t, email, role: data.role, halaqaIds: data.halaqaIds });
  batch.delete(ticketRef(m, t));
  batch.set(doc(db, 'users', uid), { mosqueIds: arrayUnion(m) }, { merge: true });
  await batch.commit();
}
export async function roster(m: string) {
  const snap = await getDocsFromServer(collection(db, 'mosques', m, 'members'));
  return snap.docs.map((d) => ({ uid: d.id, ...(d.data() as MosqueMember) }));
}
export const revoke = (m: string, u: string) => deleteDoc(memberRef(m, u));
export const assign = (m: string, u: string, halaqaIds: string[]) =>
  updateDoc(memberRef(m, u), { halaqaIds });
