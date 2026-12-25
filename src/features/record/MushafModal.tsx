import { useEffect, useRef, useState } from 'preact/hooks';
import { CHILD_STATS_BASE_URL } from '../../config';
import { useModalBack } from '../../hooks/useAndroidBack';
import {
  mushafLink,
  readMushafCount,
  readMushafMarksLink,
  readMushafState,
  isMushafReady,
  type MushafRestore,
} from '../../domain/mushafLink';
import type { SuraAssignment } from '../../types';
import type { MushafBook } from '../../domain/mushafBook';

interface Props {
  /** 'اللوح' or 'الماضي' — passed through to the viewer header. */
  label: string;
  /** The ward being recited: what the viewer opens on. */
  list: readonly SuraAssignment[];
  studentName: string;
  /** Distinguishes this open from any earlier one, so a stale message is dropped. */
  token: string;
  /** Parent's WhatsApp number (normalized); the viewer's send button opens that chat. */
  phone?: string;
  /** The student's mushaf from earlier sessions (red / fixed-green words). */
  history?: MushafBook | null;
  /** Number of mistakes the teacher tapped while the viewer was open. Omitted
   *  when the viewer is opened just to READ a ward (the new assignment has no
   *  score to feed), in which case the count is dropped — but the message is
   *  still what closes the frame, because the viewer's own close button is
   *  what sends it. */
  onCount?: (count: number, marksLink: string | null) => void;
  /** What to reopen with: the red words and taps the viewer was last closed with. */
  restore?: MushafRestore | null;
  /** The viewer's state on close, to hand back as `restore` next time. Called
   *  just before `onCount`, and only when `onCount` is. */
  onState?: (state: MushafRestore & { total: number }) => void;
  onClose: () => void;
}

/**
 * The viewer is a standalone page under /mushaf/, not part of this bundle: it
 * carries its own fonts, page data and printed-page coordinates, and none of
 * that belongs in the app's chunk. It is embedded here rather than opened in a
 * tab so the teacher stays inside the session being recorded, and it hands the
 * count back over postMessage.
 */
export function MushafModal({
  label,
  list,
  studentName,
  token,
  phone,
  history,
  onCount,
  restore,
  onState,
  onClose,
}: Props) {
  // The installed app's local origin only hosts the teacher bundle. Keep names
  // and parent phone numbers out of the remote viewer's query string.
  const android = import.meta.env.MODE === 'android';
  const remote = android ? new URL('../mushaf/', CHILD_STATS_BASE_URL) : null;
  const viewerOrigin = remote?.origin ?? window.location.origin;
  const frame = useRef<HTMLIFrameElement>(null);
  const src = mushafLink(list, {
    base: remote?.href,
    name: android ? undefined : studentName,
    ward: label,
    token,
    phone: android ? undefined : phone,
    restore: restore ?? undefined,
    history,
  });
  const closedRef = useRef(false);
  // Until the viewer reports that it is showing the ward there may be
  // nothing on screen to close with, hence the temporary button.
  const [viewerUp, setViewerUp] = useState(false);

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== viewerOrigin) return;
      if (android && (!e.source || e.source !== frame.current?.contentWindow)) return;
      if (isMushafReady(e.data, token)) {
        setViewerUp(true);
        return;
      }
      const count = readMushafCount(e.data, token);
      if (count === null || closedRef.current) return;
      closedRef.current = true;
      const state = readMushafState(e.data, token);
      if (onCount && state) onState?.(state);
      onCount?.(count, readMushafMarksLink(e.data, token, viewerOrigin));
      onClose();
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [token, onCount, onState, onClose, viewerOrigin, android]);

  useModalBack(src ? onClose : undefined, viewerUp && !!onCount);
  if (!src) return null;

  return (
    <div class="fixed inset-0 z-50 bg-[#FFF9F1] flex flex-col" dir="rtl">
      {!viewerUp && (
        <div class="flex items-center px-4 py-2 border-b border-hairline bg-white">
          <button
            type="button"
            class="text-2xl leading-none text-[#5B5646] px-1"
            aria-label="إغلاق المصحف"
            onClick={onClose}
          >
            &times;
          </button>
          {android && <span class="text-xs text-taupe">فتح المصحف يحتاج اتصالًا بالإنترنت</span>}
        </div>
      )}
      {android && (
        <div class="bg-white text-center text-sm font-bold text-ink-dark py-1">{studentName}</div>
      )}
      <iframe
        ref={frame}
        title="المصحف"
        src={src}
        referrerPolicy="no-referrer"
        class="flex-1 w-full border-0"
        data-testid="mushaf-frame"
      />
    </div>
  );
}
