import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { GeoInstallError, installGeoFile, prune, type InstallResult } from './install.js';
import { GEO_DBS, type GeoDbDef } from './registry.js';

/**
 * The IP files folder: whoever runs the server copies database files there, in a fixed structure
 * (bots/..., geoip/...). AFT never searches those files directly, because copying a new one over
 * the old would give wrong answers half way through; it installs a checked copy of its own.
 */
export const FOLDER_DBS: GeoDbDef[] = GEO_DBS.filter((d) => d.source === 'folder');

/** A file changed less than this ago may still be copying. */
export const SETTLE_MS = 30_000;

export interface FolderFile {
  path: string;
  /** Changes whenever the file does. */
  version: string;
  /** Also changes when its permissions or its .crc file do: a refused file is then tried again. */
  stamp: string;
  /** False while it may still be copying. */
  settled: boolean;
}

export async function folderFile(root: string, def: GeoDbDef, now = Date.now()): Promise<FolderFile | null> {
  const file = path.join(root, def.folderPath!);
  const s = await stat(file).catch(() => null);
  if (!s?.isFile() || !s.size) return null;
  const crc = await stat(`${file}.crc`).catch(() => null);
  const id = createHash('sha1').update(`${s.size}:${s.mtimeMs}`).digest('hex').slice(0, 6);
  return {
    path: file,
    version: `${s.mtime.toISOString().slice(0, 10)} ${id}`,
    stamp: `${id}:${s.ctimeMs}:${crc?.mtimeMs ?? 0}`,
    // ctime also moves when a copy tool sets an old modification time on a file it just wrote.
    settled: now - Math.max(s.mtimeMs, s.ctimeMs) >= SETTLE_MS,
  };
}

/** Creates the empty folder structure, so it is clear where the files go. */
export async function createFolders(root: string): Promise<void> {
  for (const d of FOLDER_DBS) await mkdir(path.dirname(path.join(root, d.folderPath!)), { recursive: true });
}

/** Installs a checked copy of a file from the folder; the original stays where it is. */
export async function installFromFolder(
  def: GeoDbDef,
  file: FolderFile,
  opts: { dataDir: string },
): Promise<InstallResult> {
  const before = await stat(file.path);
  const crc = Number((await readFile(`${file.path}.crc`, 'utf8').catch(() => '')).trim() || NaN);
  const res = await installGeoFile(def, file.path, {
    dataDir: opts.dataDir,
    version: file.version,
    keepSource: true,
    crc: Number.isInteger(crc) ? crc : null,
  });
  const after = await stat(file.path).catch(() => null);
  if (after?.mtimeMs !== before.mtimeMs || after.size !== before.size) {
    await rm(path.join(opts.dataDir, res.file), { force: true });
    throw new GeoInstallError('The file changed while it was being read');
  }
  return res;
}

/** Removes all but the newest installed copy; call it once the new one is recorded. */
export const dropOldCopies = (dataDir: string, def: GeoDbDef) =>
  prune(path.join(dataDir, 'geo', def.code), def.ext, 1);
