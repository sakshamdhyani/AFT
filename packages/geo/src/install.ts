import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createGunzip } from 'node:zlib';
import yauzl from 'yauzl';
import { openReader, verifyReader } from './geodb.js';
import { dbipUrl, ip2lUrl, type GeoDbDef } from './registry.js';

/** Biggest file we accept (commercial IP2Location BINs are a few hundred MB). */
const MAX_BYTES = 2 * 1024 ** 3;

export interface InstallResult {
  /** Path relative to DATA_DIR, e.g. geo/dbip_city_lite/2026-12_mj3x.mmdb */
  file: string;
  version: string;
  size: number;
}

export class GeoInstallError extends Error {}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const tmpName = (dir: string, p: string) => path.join(dir, `.${p}-${randomBytes(6).toString('hex')}`);

function limit(max: number): Transform {
  let n = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      n += chunk.length;
      if (n > max) cb(new GeoInstallError('The file is too large'));
      else cb(null, chunk);
    },
  });
}

async function head(file: string, n: number): Promise<Buffer> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** Extracts the first entry with one of the extensions from a ZIP file. */
function unzipOne(zip: string, exts: string[], out: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zip, { lazyEntries: true }, (err, zf) => {
      if (err || !zf) return reject(new GeoInstallError('The ZIP file could not be read'));
      let found = false;
      zf.on('entry', (entry: yauzl.Entry) => {
        const name = entry.fileName.toLowerCase();
        if (found || name.endsWith('/') || !exts.some((e) => name.endsWith(e))) return zf.readEntry();
        found = true;
        if (entry.uncompressedSize > MAX_BYTES) return reject(new GeoInstallError('The file is too large'));
        zf.openReadStream(entry, (e2, rs) => {
          if (e2 || !rs) return reject(new GeoInstallError('The ZIP entry could not be read'));
          pipeline(rs, limit(MAX_BYTES), createWriteStream(out))
            .then(() => {
              zf.close();
              resolve();
            })
            .catch(reject);
        });
      });
      zf.on('end', () => {
        if (!found) reject(new GeoInstallError(`The ZIP holds no ${exts.join(' or ')} file`));
      });
      zf.on('error', reject);
      zf.readEntry();
    });
  });
}

/**
 * Turns a downloaded or uploaded file (plain, .gz or .zip) into the database file, checks it opens
 * and answers for well-known addresses, then moves it into DATA_DIR/geo/<code>/. A failed check
 * leaves the installed file untouched (docs/build/07 §5.4).
 */
export async function installGeoFile(
  def: GeoDbDef,
  src: string,
  opts: {
    dataDir: string;
    version: string;
    keepSource?: boolean;
    /** Expected CRC-32 of the file. */
    crc?: number | null;
  },
): Promise<InstallResult> {
  const dir = path.join(opts.dataDir, 'geo', def.code);
  await mkdir(dir, { recursive: true });
  const work = tmpName(dir, 'x');
  try {
    const magic = await head(src, 4);
    if (magic[0] === 0x1f && magic[1] === 0x8b) {
      await pipeline(createReadStream(src), createGunzip(), limit(MAX_BYTES), createWriteStream(work));
    } else if (magic[0] === 0x50 && magic[1] === 0x4b) {
      await unzipOne(src, [`.${def.ext}`], work);
    } else {
      const text = magic.toString('latin1');
      if (/^[\x20-\x7e]{4}$/.test(text) && def.ext === 'bin') {
        // IP2Location answers errors as short text ("NO PERMISSION", "INVALID TOKEN"…).
        const body = (await head(src, 300)).toString('utf8').trim();
        if (body.length < 300 && ![...body].some((ch) => ch.charCodeAt(0) < 9))
          throw new GeoInstallError(`Provider said: ${body}`);
      }
      await pipeline(createReadStream(src), limit(MAX_BYTES), createWriteStream(work));
    }
    if (opts.crc != null) {
      let sum = 0;
      for await (const chunk of createReadStream(work, { highWaterMark: 1 << 20 }))
        sum = crc32(chunk as Buffer, sum);
      if (sum !== opts.crc)
        throw new GeoInstallError('The file does not match its .crc file: copy both again');
    }
    let problem: string | null;
    try {
      const reader = openReader(def.reader, work);
      try {
        problem = verifyReader(def, reader);
      } finally {
        reader.close();
      }
    } catch (err) {
      problem = `The file is not a valid ${def.source === 'folder' ? def.name : def.ext === 'mmdb' ? 'MMDB' : 'IP2Location BIN'} database (${err instanceof Error ? err.message : err})`;
    }
    if (problem) throw new GeoInstallError(problem);
    const safeVersion = opts.version.replace(/[^\w.-]/g, '_').slice(0, 40);
    const name = `${safeVersion}_${Date.now().toString(36)}.${def.ext}`;
    await rename(work, path.join(dir, name));
    const size = (await stat(path.join(dir, name))).size;
    await prune(dir, def.ext, 2);
    return { file: path.posix.join('geo', def.code, name), version: opts.version, size };
  } finally {
    await rm(work, { force: true });
    if (!opts.keepSource) await rm(src, { force: true });
  }
}

/** Keeps the newest `keep` files (the previous one may still be open in a router process). */
export async function prune(dir: string, ext: string, keep: number): Promise<void> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(`.${ext}`) && !f.startsWith('.'));
  const withTime = await Promise.all(
    files.map(async (f) => ({ f, t: (await stat(path.join(dir, f))).mtimeMs })),
  );
  withTime.sort((a, b) => b.t - a.t);
  for (const { f } of withTime.slice(keep)) await rm(path.join(dir, f), { force: true });
}

async function fetchToFile(fetchFn: FetchFn, url: string, file: string): Promise<Response> {
  const res = await fetchFn(url, { redirect: 'follow', signal: AbortSignal.timeout(15 * 60_000) });
  if (!res.ok || !res.body) return res;
  await pipeline(Readable.fromWeb(res.body as never), limit(MAX_BYTES), createWriteStream(file));
  return res;
}

/** Downloads the newest release of a database and installs it. */
export async function downloadGeoDb(
  def: GeoDbDef,
  opts: { dataDir: string; token?: string | null; fetch?: FetchFn; now?: Date },
): Promise<InstallResult> {
  const fetchFn = opts.fetch ?? fetch;
  const now = opts.now ?? new Date();
  const dir = path.join(opts.dataDir, 'geo', def.code);
  await mkdir(dir, { recursive: true });
  const dl = tmpName(dir, 'dl');
  try {
    if (def.source === 'dbip' && def.dbipStem) {
      // The month's file appears in the first days of the month; fall back to last month.
      for (const back of [0, 1]) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
        const res = await fetchToFile(fetchFn, dbipUrl(def.dbipStem, d), dl);
        if (res.ok) {
          const version = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
          return await installGeoFile(def, dl, { dataDir: opts.dataDir, version });
        }
        if (res.status !== 404) throw new GeoInstallError(`Download failed: HTTP ${res.status}`);
      }
      throw new GeoInstallError('No DB-IP release found for this or last month');
    }
    if (def.source === 'ip2location' && def.ip2lPackage) {
      if (!opts.token) throw new GeoInstallError('Add your IP2Location download token first');
      const res = await fetchToFile(fetchFn, ip2lUrl(def.ip2lPackage, opts.token), dl);
      if (!res.ok) throw new GeoInstallError(`Download failed: HTTP ${res.status}`);
      return await installGeoFile(def, dl, {
        dataDir: opts.dataDir,
        version: now.toISOString().slice(0, 10),
      });
    }
    throw new GeoInstallError('This database is installed by uploading a file');
  } finally {
    await rm(dl, { force: true });
  }
}
