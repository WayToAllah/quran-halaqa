import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sharePng } from '../features/stats/shareCard';
import { downloadXlsx } from './excel';

const native = vi.hoisted(() => ({
  writeFile: vi.fn(async ({ path }: { path: string; data: string }) => ({
    uri: 'file:///cache/' + path,
  })),
  readdir: vi.fn(async () => ({
    files: [
      { name: 'old', mtime: 1, type: 'directory' },
      { name: 'in-use', mtime: Date.now(), type: 'directory' },
    ],
  })),
  rmdir: vi.fn(async () => {}),
  share: vi.fn(async () => ({})),
}));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Cache: 'CACHE' }, Filesystem: native }));
vi.mock('@capacitor/share', () => ({ Share: native }));

beforeEach(() => {
  vi.stubEnv('MODE', 'android');
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllEnvs());

it('shares PNGs from distinct cache URIs and prunes only old exports', async () => {
  const png = new Blob(['abc'], { type: 'image/png' });
  for (let i = 0; i < 2; i++) {
    expect(await sharePng(png, 'النجوم.png', 'الحضور')).toBe('shared');
    const [options] = native.writeFile.mock.calls[i];
    expect(options).toMatchObject({ data: 'YWJj', directory: 'CACHE', recursive: true });
    expect(options.path).toMatch(/^shared-reports\/[^/]+\/النجوم\.png$/);
    expect(native.share).toHaveBeenCalledWith({
      files: ['file:///cache/' + options.path],
      title: 'الحضور',
    });
  }
  expect(native.writeFile.mock.calls[0][0].path).not.toBe(native.writeFile.mock.calls[1][0].path);
  expect(native.rmdir).toHaveBeenCalledTimes(2);
  expect(native.rmdir).toHaveBeenCalledWith({
    path: 'shared-reports/old',
    directory: 'CACHE',
    recursive: true,
  });
});

it('shares an Excel workbook through the same cache', async () => {
  await downloadXlsx(
    { title: 'الطلاب', header: ['الاسم'], rows: [['أحمد']], widths: [16] },
    'طلاب.xlsx',
  );
  const [{ path, data }] = native.writeFile.mock.calls[0];
  expect(path).toMatch(/\/طلاب\.xlsx$/);
  expect(atob(data).slice(0, 2)).toBe('PK');
  expect(native.share).toHaveBeenCalledWith({ files: ['file:///cache/' + path], title: 'الطلاب' });
});

it('distinguishes cancellation from failure and removes unshared reports', async () => {
  native.share.mockRejectedValueOnce(new Error('Share canceled'));
  expect(await sharePng(new Blob(['abc']), 'a.png', 'a')).toBe('cancelled');
  const [{ path }] = native.writeFile.mock.calls[0];
  expect(native.rmdir).toHaveBeenCalledWith({
    path: path.slice(0, path.lastIndexOf('/')),
    directory: 'CACHE',
    recursive: true,
  });
  native.share.mockRejectedValueOnce(new Error('Failed'));
  expect(await sharePng(new Blob(['abc']), 'b.png', 'b')).toBe('failed');
});
