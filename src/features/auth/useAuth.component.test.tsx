import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, cleanup, fireEvent } from '@testing-library/preact';
import type { MosqueMember } from '../../types';

const getMembershipMock = vi.fn();
const watchAssignmentMock = vi.fn();
let authCallback: ((u: unknown) => void) | null = null;

vi.mock('../../data/firebase', () => ({ auth: {}, db: {} }));
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => void) => {
    authCallback = cb;
    return () => {};
  },
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
}));
vi.mock('../../data/mosques.repo', () => ({
  getMembership: (...args: unknown[]) => getMembershipMock(...args),
  watchAssignment: (...args: unknown[]) => watchAssignmentMock(...args),
}));

const { useAuth } = await import('./useAuth');

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="status">{auth.status}</span>
      <span data-testid="uid">{auth.user?.uid}</span>
      <span data-testid="role">{auth.member?.role}</span>
      <span data-testid="offline">{auth.offlineSession ? 'stale' : 'live'}</span>
      <button onClick={() => auth.retryMembership()}>retry</button>
    </div>
  );
}

function fbError(code: string) {
  return Object.assign(new Error(code), { code });
}

const USER = { uid: 'uid_1' };
const CACHE_KEY = 'halaqa:member:altayseer:uid_1';

function setOnLine(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  authCallback = null;
  setOnLine(true);
});

afterEach(() => {
  cleanup();
  setOnLine(true);
});

async function signIn() {
  render(<Probe />);
  await waitFor(() => expect(authCallback).toBeTruthy());
  authCallback!(USER);
}

function delayNextCheck() {
  let resolve!: (member: MosqueMember | null) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<MosqueMember | null>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  getMembershipMock.mockReturnValueOnce(pending);
  return { resolve, reject };
}

describe('useAuth — membership outcomes', () => {
  it('opens the app and remembers the confirmation when the server says yes', async () => {
    getMembershipMock.mockResolvedValue({ role: 'owner' });
    await signIn();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('ready'));
    expect(screen.getByTestId('offline')).toHaveTextContent('live');
    expect(localStorage.getItem(CACHE_KEY)).toContain('owner');
  });

  it('denies when the server answers that there is no membership', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ role: 'owner' }));
    getMembershipMock.mockResolvedValue(null);
    await signIn();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('denied'));
    // A revoked account must not keep opening offline off an old confirmation.
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it('opens offline against a previous confirmation instead of locking out', async () => {
    // This is the reported lockout: the session is valid, the device has been
    // confirmed before, and only the network is missing.
    localStorage.setItem(CACHE_KEY, JSON.stringify({ role: 'owner' }));
    setOnLine(false);
    getMembershipMock.mockRejectedValue(fbError('unavailable'));
    await signIn();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('ready'));
    expect(screen.getByTestId('offline')).toHaveTextContent('stale');
  });

  it('reports unreachable — NOT denied — when it cannot ask and has no record', async () => {
    setOnLine(false);
    getMembershipMock.mockRejectedValue(fbError('unavailable'));
    await signIn();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('unreachable'));
  });

  it('still denies on a real refusal even with a cached confirmation', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ role: 'owner' }));
    getMembershipMock.mockRejectedValue(fbError('permission-denied'));
    await signIn();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('denied'));
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it('recovers on retry once the connection is back, without a new sign-in', async () => {
    setOnLine(false);
    getMembershipMock.mockRejectedValue(fbError('unavailable'));
    await signIn();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('unreachable'));

    setOnLine(true);
    getMembershipMock.mockResolvedValue({ role: 'owner' });
    fireEvent.click(screen.getByText('retry'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('ready'));
    expect(screen.getByTestId('offline')).toHaveTextContent('live');
  });

  it('goes back to signed-out when the session ends', async () => {
    getMembershipMock.mockResolvedValue({ role: 'owner' });
    await signIn();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('ready'));
    authCallback!(null);
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signed-out'));
  });
});

describe('useAuth — overlapping membership checks', () => {
  it('stays signed out when an earlier confirmation arrives late', async () => {
    const pending = delayNextCheck();
    await signIn();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('checking-membership'),
    );
    act(() => authCallback!(null));
    await act(async () => pending.resolve({ role: 'admin' }));
    expect(screen.getByTestId('status')).toHaveTextContent('signed-out');
    expect(screen.getByTestId('uid')).toBeEmptyDOMElement();
    expect(screen.getByTestId('role')).toBeEmptyDOMElement();
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it('does not grant a denied account the previous account’s delayed membership', async () => {
    const pending = delayNextCheck();
    await signIn();
    getMembershipMock.mockResolvedValueOnce(null);
    await act(async () => authCallback!({ uid: 'uid_2' }));
    expect(screen.getByTestId('status')).toHaveTextContent('denied');

    await act(async () => pending.resolve({ role: 'owner' }));
    expect(screen.getByTestId('uid')).toHaveTextContent('uid_2');
    expect(screen.getByTestId('role')).toBeEmptyDOMElement();
    expect(screen.getByTestId('status')).toHaveTextContent('denied');
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it('clears an offline session while checking another account', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ role: 'owner' }));
    getMembershipMock.mockRejectedValueOnce(fbError('unavailable'));
    await signIn();
    await waitFor(() => expect(screen.getByTestId('offline')).toHaveTextContent('stale'));
    const pending = delayNextCheck();
    act(() => authCallback!({ uid: 'uid_2' }));
    expect(screen.getByTestId('status')).toHaveTextContent('checking-membership');
    expect(screen.getByTestId('role')).toBeEmptyDOMElement();
    expect(screen.getByTestId('offline')).toHaveTextContent('live');
    await act(async () => pending.resolve(null));
    expect(screen.getByTestId('status')).toHaveTextContent('denied');
  });

  it('keeps a successful retry and its cache when the original request rejects', async () => {
    const pending = delayNextCheck();
    await signIn();
    getMembershipMock.mockResolvedValueOnce({ role: 'owner' });
    fireEvent.click(screen.getByText('retry'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('ready'));

    await act(async () => pending.reject(fbError('permission-denied')));
    expect(screen.getByTestId('status')).toHaveTextContent('ready');
    expect(screen.getByTestId('role')).toHaveTextContent('owner');
    expect(localStorage.getItem(CACHE_KEY)).toContain('owner');
  });

  it('rechecks a changed assignment and ignores later callbacks from the old watcher', async () => {
    const teacher = { role: 'teacher', email: 'teacher@example.com', halaqaIds: ['main'] };
    const unsubscribe = vi.fn();
    watchAssignmentMock.mockReturnValueOnce(unsubscribe);
    getMembershipMock.mockResolvedValueOnce(teacher);
    await signIn();
    await waitFor(() => expect(watchAssignmentMock).toHaveBeenCalledOnce());
    const changed = watchAssignmentMock.mock.calls[0][3];

    const pending = delayNextCheck();
    act(() => changed());
    expect(screen.getByTestId('status')).toHaveTextContent('checking-membership');
    expect(unsubscribe).toHaveBeenCalledOnce();
    getMembershipMock.mockResolvedValueOnce({ role: 'owner' });
    await act(async () => authCallback!({ uid: 'uid_2' }));
    act(() => changed());
    await act(async () => pending.resolve(null));

    expect(getMembershipMock).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('uid')).toHaveTextContent('uid_2');
    expect(screen.getByTestId('status')).toHaveTextContent('ready');
    expect(screen.getByTestId('role')).toHaveTextContent('owner');
  });

  it('ignores a response after the tenant shell unmounts', async () => {
    const pending = delayNextCheck();
    await signIn();
    cleanup();
    await act(async () => pending.resolve({ role: 'owner' }));
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });
});
