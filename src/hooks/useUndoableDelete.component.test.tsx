import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import { ToastProvider } from '../ui/ToastProvider';
import { WriteConflictError } from '../data/writeConflict';
import { useUndoableDelete } from './useUndoableDelete';

const original = [{ id: 'day', label: 'جلسة الطالب' }];
function Example({
  rows,
  remove,
  restore,
}: {
  rows: typeof original;
  remove: () => Promise<void>;
  restore: () => Promise<void>;
}) {
  const { pendingIds, requestDelete } = useUndoableDelete(rows);
  return (
    <>
      {rows
        .filter((r) => !pendingIds.has(r.id))
        .map((r) => (
          <div key={r.id}>{r.label}</div>
        ))}
      <button onClick={() => requestDelete('day', 'تم الحذف', remove, restore)}>احذف</button>
    </>
  );
}
function open(
  remove = vi.fn().mockResolvedValue(undefined),
  restore = vi.fn().mockResolvedValue(undefined),
) {
  const tree = (rows: typeof original) => (
    <ToastProvider>
      <Example rows={rows} remove={remove} restore={restore} />
    </ToastProvider>
  );
  const view = render(tree(original));
  fireEvent.click(screen.getByText('احذف'));
  return (rows: typeof original) => view.rerender(tree(rows));
}
describe('concurrent delete and restore', () => {
  it('keeps a record visible if the reviewed version changed before deletion', async () => {
    open(vi.fn().mockRejectedValue(new WriteConflictError('changed')));
    expect(await screen.findByText(/راجع آخر نسخة/)).toBeInTheDocument();
    expect(screen.getByText('جلسة الطالب')).toBeInTheDocument();
    expect(screen.queryByText('تراجع')).toBeNull();
  });
  it('keeps a new record with the same key visible after the deletion was acknowledged', async () => {
    const change = open();
    await screen.findByText('تراجع');
    change([]);
    change([{ id: 'day', label: 'حضور جديد' }]);
    expect(screen.getByText('حضور جديد')).toBeInTheDocument();
  });
  it('does not hide the restored row if someone else already restored it', async () => {
    open(undefined, vi.fn().mockRejectedValue(new WriteConflictError('exists')));
    fireEvent.click(await screen.findByText('تراجع'));
    expect(await screen.findByText(/نسخة موجودة بالفعل/)).toBeInTheDocument();
    expect(screen.getByText('جلسة الطالب')).toBeInTheDocument();
  });
});
