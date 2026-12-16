import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl, { type Entry, type ZipFile } from 'yauzl';
import { ValidationError } from '@aft/config';

export const ZIP_LIMITS = {
  maxZipBytes: 50 * 1024 * 1024,
  maxFiles: 2000,
  maxUncompressedBytes: 200 * 1024 * 1024,
};

/** Static web files only: nothing the server would execute (docs/build/08 §6). */
const ALLOWED_EXT = new Set(
  (
    'html htm css js mjs json txt xml svg png jpg jpeg gif webp avif ico bmp tif tiff ' +
    'woff woff2 ttf otf eot mp4 webm ogv mp3 ogg wav m4a map webmanifest pdf csv md'
  ).split(' '),
);

export interface ZipResult {
  files: number;
  bytes: number;
  skipped: string[];
}

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

function open(buf: Buffer): Promise<ZipFile> {
  return new Promise((resolve, reject) =>
    yauzl.fromBuffer(
      buf,
      { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true },
      (err, zf) => (err || !zf ? reject(err ?? new Error('zip')) : resolve(zf)),
    ),
  );
}

function listEntries(zf: ZipFile): Promise<Entry[]> {
  return new Promise((resolve, reject) => {
    const out: Entry[] = [];
    zf.on('entry', (e: Entry) => {
      out.push(e);
      zf.readEntry();
    });
    zf.on('end', () => resolve(out));
    zf.on('error', reject);
    zf.readEntry();
  });
}

function readStream(zf: ZipFile, e: Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) =>
    zf.openReadStream(e, (err, s) => (err || !s ? reject(err ?? new Error('zip')) : resolve(s))),
  );
}

/** A safe relative path, or null for anything that could escape the folder. */
export function safeRelPath(name: string): string | null {
  if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name))
    return null;
  const parts = name.split('/').filter((p) => p !== '' && p !== '.');
  if (!parts.length || parts.some((p) => p === '..')) return null;
  return parts.join('/');
}

/**
 * Extracts a landing/offer ZIP into `dest`, replacing what was there.
 * Rejects zip-slip paths, symlinks, too many or too large files; skips non-static file types.
 * A single top-level folder is flattened; index.html must end up at the root.
 */
export async function extractZip(buf: Buffer, dest: string): Promise<ZipResult> {
  if (buf.length > ZIP_LIMITS.maxZipBytes) throw new ValidationError('The archive is larger than 50 MB');
  let zf: ZipFile;
  try {
    zf = await open(buf);
  } catch (e) {
    throw new ValidationError(`Not a valid ZIP archive: ${(e as Error).message}`);
  }
  try {
    let entries: Entry[];
    try {
      entries = await listEntries(zf);
    } catch (e) {
      throw new ValidationError(`Unsafe or broken ZIP archive: ${(e as Error).message}`);
    }
    const files: { e: Entry; rel: string }[] = [];
    let total = 0;
    for (const e of entries) {
      if (e.fileName.endsWith('/')) continue; // directory
      const mode = (e.externalFileAttributes >>> 16) & S_IFMT;
      if (mode === S_IFLNK) throw new ValidationError(`Symbolic links are not allowed (${e.fileName})`);
      const rel = safeRelPath(e.fileName);
      if (!rel) throw new ValidationError(`Unsafe path in archive: ${e.fileName}`);
      if (rel.startsWith('__MACOSX/') || rel.endsWith('.DS_Store')) continue;
      total += e.uncompressedSize;
      files.push({ e, rel });
    }
    if (files.length > ZIP_LIMITS.maxFiles)
      throw new ValidationError(`The archive has more than ${ZIP_LIMITS.maxFiles} files`);
    if (total > ZIP_LIMITS.maxUncompressedBytes)
      throw new ValidationError('The archive unpacks to more than 200 MB');

    // Flatten a single wrapping folder (zip of "my-lander/" instead of its contents).
    const tops = new Set(files.map((f) => f.rel.split('/')[0]));
    if (tops.size === 1 && files.every((f) => f.rel.includes('/'))) {
      const strip = `${[...tops][0]}/`;
      for (const f of files) f.rel = f.rel.slice(strip.length);
    }

    const skipped: string[] = [];
    const keep = files.filter((f) => {
      const ext = path.extname(f.rel).slice(1).toLowerCase();
      if (ALLOWED_EXT.has(ext)) return true;
      skipped.push(f.rel);
      return false;
    });
    if (!keep.some((f) => f.rel.toLowerCase() === 'index.html' || f.rel.toLowerCase() === 'index.htm')) {
      throw new ValidationError('The archive must contain index.html at its root');
    }

    const tmp = `${dest}.tmp-${randomBytes(4).toString('hex')}`;
    await mkdir(tmp, { recursive: true });
    const root = path.resolve(tmp) + path.sep;
    let bytes = 0;
    try {
      for (const f of keep) {
        const out = path.resolve(tmp, f.rel);
        if (!out.startsWith(root)) throw new ValidationError(`Unsafe path in archive: ${f.rel}`);
        await mkdir(path.dirname(out), { recursive: true });
        await pipeline(await readStream(zf, f.e), createWriteStream(out, { flags: 'wx' }));
        bytes += f.e.uncompressedSize;
      }
      await rm(dest, { recursive: true, force: true });
      await mkdir(path.dirname(dest), { recursive: true });
      await rename(tmp, dest);
    } catch (e) {
      await rm(tmp, { recursive: true, force: true });
      if ((e as { code?: string }).code === 'EEXIST')
        throw new ValidationError('The archive lists the same file twice');
      throw e;
    }
    return { files: keep.length, bytes, skipped };
  } finally {
    zf.close();
  }
}
