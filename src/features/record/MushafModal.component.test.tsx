import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { MushafModal } from './MushafModal';
import type { SuraAssignment } from '../../types';

function renderModal(opts: { list?: SuraAssignment[]; token?: string } = {}) {
  const onCount = vi.fn();
  const onClose = vi.fn();
  const result = render(
    <MushafModal
      label="اللوح"
      list={opts.list ?? [{ sura: 'النبأ', from: '1', to: '40' }]}
      studentName="زيد احمد"
      token={opts.token ?? 'r_9'}
      onCount={onCount}
      onClose={onClose}
    />,
  );
  return { onCount, onClose, ...result };
}

function postFromViewer(data: unknown) {
  window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('MushafModal', () => {
  it('on Android only accepts public marks from its own remote viewer', async () => {
    vi.stubEnv('MODE', 'android');
    // Capture the frame navigation locally without making a network request.
    const setSrc = vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(() => {});
    const source = {} as Window;
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(source);
    const onCount = vi.fn();
    const origin = 'https://waytoallah.github.io';
    const link = origin + '/quran-halaqa/mushaf/?e=3.2.1';
    const data = { type: 'mushaf-count', id: 'r_1', count: 1, link };
    try {
      render(
        <MushafModal
          label="اللوح"
          list={[{ sura: 'النبأ', from: '1', to: '40' }]}
          studentName="زيد"
          phone="201000000000"
          token="r_1"
          onCount={onCount}
          onClose={vi.fn()}
        />,
      );
      const target = new URL(setSrc.mock.calls[0][0]);
      expect(target.origin + target.pathname).toBe(origin + '/quran-halaqa/mushaf/');
      expect(target.searchParams.has('n')).toBe(false);
      expect(target.searchParams.has('ph')).toBe(false);
      window.dispatchEvent(new MessageEvent('message', { origin, data, source: window }));
      window.dispatchEvent(
        new MessageEvent('message', { origin: 'https://example.org', data, source }),
      );
      expect(onCount).not.toHaveBeenCalled();
      window.dispatchEvent(new MessageEvent('message', { origin, data, source }));
      await waitFor(() => expect(onCount).toHaveBeenCalledWith(1, link));
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it('opens the viewer on the ward being recited', () => {
    renderModal();
    const frame = screen.getByTestId('mushaf-frame') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toContain(`a=${encodeURIComponent('النبأ')}:1:40`);
    expect(frame.getAttribute('src')).toContain('id=r_9');
  });

  it("opens with the student's earlier mistakes from the mushaf book", () => {
    render(
      <MushafModal
        label="اللوح"
        list={[{ sura: 'النبأ', from: '1', to: '40' }]}
        studentName="زيد"
        token="r_1"
        history={{ red: '78.1.2', green: '78.2.1' }}
        onClose={vi.fn()}
      />,
    );
    const src = screen.getByTestId('mushaf-frame').getAttribute('src')!;
    expect(src).toContain('hr=78.1.2');
    expect(src).toContain('hg=78.2.1');
  });

  it('leaves the name and the ward to the viewer instead of repeating them above it', () => {
    renderModal();
    expect(screen.queryByText('زيد احمد')).toBeNull();
    expect(screen.queryByText('اللوح')).toBeNull();
  });

  it('drops its own close button once the viewer says it is showing the ward', async () => {
    renderModal();
    postFromViewer({ type: 'mushaf-ready', id: 'r_9' });
    await waitFor(() => expect(screen.queryByLabelText('إغلاق المصحف')).toBeNull());
  });

  it('keeps a way out when the viewer loads but cannot place the ward', async () => {
    const user = userEvent.setup();
    const { onClose, onCount } = renderModal();
    // The frame is up, but no ward: the viewer falls back to its picker and
    // never reports ready, so the teacher must still be able to back out.
    fireEvent.load(screen.getByTestId('mushaf-frame'));
    await new Promise((r) => setTimeout(r, 10));
    await user.click(screen.getByLabelText('إغلاق المصحف'));
    expect(onClose).toHaveBeenCalled();
    expect(onCount).not.toHaveBeenCalled();
  });

  it('ignores a ready meant for an earlier open', async () => {
    renderModal({ token: 'r_9' });
    postFromViewer({ type: 'mushaf-ready', id: 'r_OLD' });
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.getByLabelText('إغلاق المصحف')).toBeInTheDocument();
  });

  it('hands the count back and closes when the viewer reports it', async () => {
    const { onCount, onClose } = renderModal();
    postFromViewer({ type: 'mushaf-count', id: 'r_9', count: 6 });
    await waitFor(() => expect(onCount).toHaveBeenCalledWith(6, null));
    expect(onClose).toHaveBeenCalled();
  });

  it('ignores a count meant for a different open', async () => {
    const { onCount } = renderModal({ token: 'r_9' });
    postFromViewer({ type: 'mushaf-count', id: 'r_OLD', count: 3 });
    await new Promise((r) => setTimeout(r, 10));
    expect(onCount).not.toHaveBeenCalled();
  });

  it('ignores unrelated messages on the window', async () => {
    const { onCount } = renderModal();
    postFromViewer({ type: 'other', id: 'r_9', count: 3 });
    await new Promise((r) => setTimeout(r, 10));
    expect(onCount).not.toHaveBeenCalled();
  });

  it('reports the count once even if the message arrives twice', async () => {
    const { onCount } = renderModal();
    postFromViewer({ type: 'mushaf-count', id: 'r_9', count: 2 });
    postFromViewer({ type: 'mushaf-count', id: 'r_9', count: 5 });
    await waitFor(() => expect(onCount).toHaveBeenCalledTimes(1));
    expect(onCount).toHaveBeenCalledWith(2, null);
  });

  it('hands back the red-marked link from the viewer', async () => {
    const { onCount } = renderModal();
    const link = window.location.origin + '/quran-halaqa/mushaf/?e=3.2.3&p=50';
    postFromViewer({ type: 'mushaf-count', id: 'r_9', count: 1, link });
    await waitFor(() => expect(onCount).toHaveBeenCalledWith(1, link));
  });

  it('drops a marks link that points anywhere else', async () => {
    const { onCount } = renderModal();
    postFromViewer({
      type: 'mushaf-count',
      id: 'r_9',
      count: 1,
      link: 'https://evil.example/mushaf/',
    });
    await waitFor(() => expect(onCount).toHaveBeenCalledWith(1, null));
  });

  it('still offers a way out while the viewer has not loaded yet', async () => {
    const user = userEvent.setup();
    const { onClose, onCount } = renderModal();
    await user.click(screen.getByLabelText('إغلاق المصحف'));
    expect(onClose).toHaveBeenCalled();
    expect(onCount).not.toHaveBeenCalled();
  });

  it('renders nothing when there is no ward to open', () => {
    const { container } = renderModal({ list: [] });
    expect(container.querySelector('[data-testid="mushaf-frame"]')).toBeNull();
  });
});
