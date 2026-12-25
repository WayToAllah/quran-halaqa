import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { PluginListenerHandle } from '@capacitor/core';

type Action = () => void;

// One shell and one native listener. A nested confirmation must consume Back
// before its editor, even when the editor re-renders with a new callback.
const overlays: { current: Action }[] = [];

export function useModalBack(close: Action | undefined, dirty = false) {
  if (import.meta.env.MODE !== 'android') return;
  const action = useRef<Action>(() => {});
  action.current = () => {
    if (!dirty || window.confirm('فيه تغييرات لسه متحفظتش. تقفل من غير حفظ؟')) close?.();
  };
  const open = !!close;
  useLayoutEffect(() => {
    if (!open) return;
    overlays.push(action);
    return () => {
      const index = overlays.indexOf(action);
      if (index !== -1) overlays.splice(index, 1);
    };
  }, [open]);
}

/** Tabs and dialogs live in memory, not browser history. At the root, send
 * the task to the background so Android can resume the current draft. */
export function useAndroidBack(returnToRecord: Action | undefined) {
  if (import.meta.env.MODE !== 'android') return;
  const fallback = useRef(returnToRecord);
  fallback.current = returnToRecord;

  useEffect(() => {
    let disposed = false;
    let handle: PluginListenerHandle | undefined;
    async function listen() {
      const { Capacitor } = await import('@capacitor/core');
      if (disposed || Capacitor.getPlatform() !== 'android') return;
      const { App } = await import('@capacitor/app');
      handle = await App.addListener('backButton', () => {
        if (disposed) return;
        const action = overlays.at(-1)?.current ?? fallback.current;
        if (action) action();
        else void App.minimizeApp();
      });
      if (disposed) void handle.remove();
    }
    void listen().catch((err) => console.warn('Android Back unavailable', err));
    return () => {
      disposed = true;
      void handle?.remove();
    };
  }, []);
}
