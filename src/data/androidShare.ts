import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const directory = Directory.Cache;
const reports = 'shared-reports';

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(blob);
  });
}

// The receiving app may read the file after Android closes the chooser.
// Prune old exports on a later share instead of revoking a URI still in use.
async function pruneOldReports() {
  const expiry = Date.now() - 60 * 60 * 1000;
  const { files } = await Filesystem.readdir({ directory, path: reports });
  for (const f of files) {
    if (f.type === 'directory' && f.mtime < expiry) {
      await Filesystem.rmdir({ directory, path: `${reports}/${f.name}`, recursive: true });
    }
  }
}

/** Share a single private cache file with the selected app; no storage permissions. */
export async function shareReport(
  blob: Blob,
  filename: string,
  title: string,
): Promise<'shared' | 'cancelled'> {
  // Never reuse a URI for a different student's report.
  const folder = `${reports}/${crypto.randomUUID()}`;
  const path = `${folder}/${filename.replace(/[\\/]/g, '-')}`;
  const { uri } = await Filesystem.writeFile({
    directory,
    path,
    data: await base64(blob),
    recursive: true,
  });
  void pruneOldReports().catch(() => {});
  try {
    await Share.share({ files: [uri], title });
    return 'shared';
  } catch (err) {
    await Filesystem.rmdir({ directory, path: folder, recursive: true }).catch(() => {});
    if (err instanceof Error && /share cancel/i.test(err.message)) return 'cancelled';
    throw err;
  }
}
