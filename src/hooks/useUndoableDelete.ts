import { useEffect, useState } from 'preact/hooks';
import { WriteConflictError } from '../data/writeConflict';
import { useToast } from '../ui/ToastProvider';

/**
 * Delete with a five-second "تراجع" window.
 *
 * The delete is committed IMMEDIATELY and undo re-writes the item, rather than
 * the item merely vanishing from the list while a timer counts down to the
 * real delete. The timer version lost deletes outright: teachers work on a
 * phone that sleeps the moment they put it down, and closing the app (or
 * losing the process) inside those five seconds meant the timer never fired —
 * the row the teacher had deleted was simply back on the next open, with
 * nothing to indicate the delete hadn't taken.
 *
 * Restoring writes the same document id back, so an undone delete is
 * indistinguishable from never having deleted: parent tracking links, the
 * record's place in the session chain and every id reference survive.
 */
export function useUndoableDelete(items: readonly { id: string }[]) {
  const { showUndoToast, showToast } = useToast();
  /** Ids hidden from the list. Kept so the row disappears on the same frame as
   * the tap, without waiting for the round trip to Firestore. */
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());

  // Optimistic hiding lasts until the data source reflects the removal.
  // A restored student or a new check-in can reuse the exact same id.
  useEffect(() => {
    if (!pendingIds.size) return;
    const visible = new Set(items.map((item) => item.id));
    const remaining = new Set([...pendingIds].filter((id) => visible.has(id)));
    if (remaining.size !== pendingIds.size) setPendingIds(remaining);
  }, [items, pendingIds]);

  function hide(id: string) {
    setPendingIds((prev) => new Set(prev).add(id));
  }
  function unhide(id: string) {
    setPendingIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  /**
   * @param performDelete commits the delete.
   * @param restore puts the deleted item back if the id is still vacant.
   */
  function requestDelete(
    id: string,
    label: string,
    performDelete: (id: string) => Promise<void>,
    restore?: () => Promise<void>,
    deleteErrorMessage?: (error: unknown) => string,
  ) {
    hide(id);

    void (async () => {
      try {
        await performDelete(id);
      } catch (err) {
        console.error('delete failed:', err);
        // Nothing was deleted, so the row must come back rather than sit
        // hidden behind a success toast that lied.
        unhide(id);
        if (err instanceof WriteConflictError) {
          showToast(
            err.reason === 'missing'
              ? 'اتحذف بالفعل من جهاز تاني.'
              : 'البيانات اتغيّرت. راجع آخر نسخة قبل الحذف.',
            true,
          );
        } else {
          showToast(
            deleteErrorMessage?.(err) ?? '⚠️ فشل الحذف — تأكد من الإنترنت وحاول تاني',
            true,
          );
        }
        return;
      }

      let undone = false;
      showUndoToast(label, () => {
        if (!restore || undone) return;
        undone = true;
        // Show it again straight away; a failed restore re-hides it below.
        unhide(id);
        void restore().catch((err) => {
          console.error('restore failed:', err);
          if (err instanceof WriteConflictError && err.reason === 'exists') {
            showToast('فيه نسخة موجودة بالفعل، احتفظنا بيها.', true);
            return;
          }
          hide(id);
          showToast('⚠️ فشل التراجع — الحذف اتم فعلاً', true);
        });
      });
    })();
  }

  return { pendingIds, requestDelete };
}
