import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { LoginScreen } from './LoginScreen';
import { TenantProvider, useTenant } from '../tenant/TenantContext';
import { DEFAULT_TENANT } from '../../config';
import { TENANT_STORAGE_KEY, rememberTenant } from '../../data/tenantStore';
import type { AuthState } from './useAuth';

function deniedAuth(): AuthState {
  return {
    status: 'denied',
    user: null,
    member: null,
    offlineSession: false,
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOutUser: vi.fn(),
    retry: vi.fn(),
  } as unknown as AuthState;
}

function Probe() {
  const { mosqueId } = useTenant();
  return <span data-testid="now">{mosqueId}</span>;
}

function setup(initial?: { mosqueId: string; halaqaId: string }) {
  return render(
    <TenantProvider initial={initial}>
      <LoginScreen auth={deniedAuth()} />
      <Probe />
    </TenantProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

/**
 * The device remembers the last mosque it was pointed at. If that mosque is one
 * the signed-in account has no membership in, useAuth lands on 'denied' — and
 * before this there was no way out but clearing browser data, because signing
 * in again just returned to the same remembered mosque.
 */
describe('LoginScreen — escaping a remembered mosque', () => {
  it('offers a way back when the remembered mosque is not the default', () => {
    setup({ mosqueId: 'alnour', halaqaId: 'h1' });
    expect(screen.getByRole('button', { name: /المسجد الافتراضي/ })).toBeInTheDocument();
  });

  it('does not offer it when the account is simply not a member anywhere', () => {
    setup(DEFAULT_TENANT);
    expect(screen.queryByRole('button', { name: /المسجد الافتراضي/ })).not.toBeInTheDocument();
  });

  it('returns to the default and forgets the stored choice', async () => {
    const user = userEvent.setup();
    rememberTenant({ mosqueId: 'alnour', halaqaId: 'h1' });
    setup({ mosqueId: 'alnour', halaqaId: 'h1' });

    await user.click(screen.getByRole('button', { name: /المسجد الافتراضي/ }));

    await waitFor(() =>
      expect(screen.getByTestId('now')).toHaveTextContent(DEFAULT_TENANT.mosqueId),
    );
    // Forgotten, not just changed in memory — otherwise the next launch would
    // walk straight back into the same dead end.
    expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBeNull();
  });

  it('still offers signing out as a separate way forward', () => {
    setup({ mosqueId: 'alnour', halaqaId: 'h1' });
    expect(screen.getByRole('button', { name: /حساب آخر/ })).toBeInTheDocument();
  });
});

vi.mock('../../hooks/useMemberships', () => ({
  useMemberships: () => ({
    options: [{ mosqueId: 'myplace', halaqaId: 'first', mosqueName: 'النور', halaqaName: 'الفجر' }],
    loading: false,
  }),
}));
vi.mock('../../data/mosqueSetup.repo', () => ({
  createMosque: vi.fn(async () => ({ mosqueId: 'created', halaqaId: 'first' })),
}));

it('registers with email without signing in to an existing account', async () => {
  const user = userEvent.setup();
  const auth = { ...deniedAuth(), status: 'signed-out' as const, signUp: vi.fn() };
  const { container } = render(
    <TenantProvider>
      <LoginScreen auth={auth} />
    </TenantProvider>,
  );
  await user.click(screen.getByText('إنشاء حساب جديد'));
  await user.type(container.querySelector('input[type=email]')!, 'test@example.org');
  await user.type(container.querySelector('input[type=password]')!, 'example123');
  await user.click(screen.getByText('إنشاء الحساب'));
  expect(auth.signUp).toHaveBeenCalledWith('test@example.org', 'example123');
  expect(auth.signIn).not.toHaveBeenCalled();
});

function accountWithoutCurrentMembership() {
  const auth = {
    ...deniedAuth(),
    user: { uid: 'teacher', isAnonymous: false } as AuthState['user'],
  };
  render(
    <TenantProvider>
      <LoginScreen auth={auth} />
      <Probe />
    </TenantProvider>,
  );
}
it('opens an existing membership on another device', async () => {
  accountWithoutCurrentMembership();
  await userEvent.setup().click(screen.getByText(/النور/));
  expect(screen.getByTestId('now')).toHaveTextContent('myplace');
});
it('can create the first mosque without a default membership', async () => {
  const user = userEvent.setup();
  accountWithoutCurrentMembership();
  await user.click(screen.getByText('إنشاء مسجد جديد'));
  await user.type(screen.getByLabelText('اسم المسجد'), 'الرحمة');
  await user.click(screen.getByText('إنشاء المسجد'));
  await waitFor(() => expect(screen.getByTestId('now')).toHaveTextContent('created'));
});

it('opens Google without submitting the password form and handles cancellation or blocked popups', async () => {
  const user = userEvent.setup();
  const signInWithGoogle = vi
    .fn()
    .mockRejectedValueOnce({ code: 'auth/popup-closed-by-user' })
    .mockRejectedValueOnce({ code: 'auth/popup-blocked' });
  const auth = { ...deniedAuth(), status: 'signed-out' as const, signInWithGoogle };
  render(
    <TenantProvider>
      <LoginScreen auth={auth} />
    </TenantProvider>,
  );
  await user.click(screen.getByText('المتابعة باستخدام Google'));
  expect(signInWithGoogle).toHaveBeenCalledTimes(1);
  await user.click(screen.getByText('إنشاء حساب جديد'));
  await user.click(screen.getByText('المتابعة باستخدام Google'));
  expect(await screen.findByText(/النوافذ المنبثقة/)).toBeInTheDocument();
  expect(auth.signIn).not.toHaveBeenCalled();
  expect(auth.signUp).not.toHaveBeenCalled();
});
