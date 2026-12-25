import { render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useAndroidBack, useModalBack } from './useAndroidBack';

const native = vi.hoisted(() => {
  const remove = vi.fn();
  return {
    remove,
    addListener: vi.fn(async (_event: string, _back: () => void) => ({ remove })),
    minimizeApp: vi.fn(),
  };
});
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android' } }));
vi.mock('@capacitor/app', () => ({ App: native }));

const tab = vi.fn();
const close = vi.fn();
const cancel = vi.fn();
const save = vi.fn();

function Shell({ root = false, editor = false, dialog = false }) {
  useAndroidBack(root ? undefined : tab);
  useModalBack(editor ? close : undefined, true);
  return dialog ? (
    <ConfirmDialog title="حذف" message="متأكد؟" onConfirm={save} onCancel={cancel} />
  ) : null;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('MODE', 'android');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('cancels the top dialog, protects edits, then returns to recording and backgrounds the app', async () => {
  const { rerender, unmount } = render(<Shell editor />);
  await waitFor(() => expect(native.addListener).toHaveBeenCalledOnce());
  const [event, back] = native.addListener.mock.calls[0];
  expect(event).toBe('backButton');
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  rerender(<Shell editor dialog />);
  back();
  expect(cancel).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();

  rerender(<Shell editor />);
  back();
  expect(confirm).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(tab).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  back();
  expect(close).toHaveBeenCalledOnce();

  rerender(<Shell />);
  back();
  expect(tab).toHaveBeenCalledOnce();
  expect(native.minimizeApp).not.toHaveBeenCalled();
  rerender(<Shell root />);
  back();
  expect(native.minimizeApp).toHaveBeenCalledOnce();
  expect(native.addListener).toHaveBeenCalledOnce();
  unmount();
  expect(native.remove).toHaveBeenCalledOnce();
});

it('does not intercept Back in a web build', async () => {
  vi.stubEnv('MODE', 'production');
  render(<Shell />);
  await vi.dynamicImportSettled();
  expect(native.addListener).not.toHaveBeenCalled();
});
