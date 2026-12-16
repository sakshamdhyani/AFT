import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildZip } from '../testing/zip-builder.js';
import { extractZip, safeRelPath } from './zip.js';

const dir = () => mkdtempSync(path.join(tmpdir(), 'aft-zip-'));

describe('extractZip', () => {
  it('extracts static files, flattens a wrapping folder and skips server code', async () => {
    const root = dir();
    const dest = path.join(root, 'l_1');
    const res = await extractZip(
      buildZip([
        { name: 'site/', mode: 0o040755 },
        { name: 'site/index.html', data: '<a href="{offer}">go</a>' },
        { name: 'site/css/app.css', data: 'body{}' },
        { name: 'site/send.php', data: '<?php echo 1;' },
      ]),
      dest,
    );
    expect(res).toMatchObject({ files: 2, skipped: ['send.php'] });
    expect(readFileSync(path.join(dest, 'index.html'), 'utf8')).toContain('{offer}');
    expect(existsSync(path.join(dest, 'css', 'app.css'))).toBe(true);
    expect(existsSync(path.join(dest, 'send.php'))).toBe(false);
  });

  it('rejects zip-slip paths and leaves nothing outside the folder', async () => {
    const root = dir();
    const dest = path.join(root, 'inner', 'l_2');
    for (const name of ['../evil.html', 'a/../../evil.html', '/abs.html']) {
      await expect(
        extractZip(
          buildZip([
            { name: 'index.html', data: 'x' },
            { name, data: 'pwned' },
          ]),
          dest,
        ),
      ).rejects.toThrow(/Unsafe|invalid|absolute/i);
    }
    expect(existsSync(path.join(root, 'evil.html'))).toBe(false);
    expect(existsSync(path.join(root, 'inner', 'evil.html'))).toBe(false);
    expect(existsSync(dest)).toBe(false);
  });

  it('rejects symlinks, archives without index.html and non-zips', async () => {
    const dest = path.join(dir(), 'l_3');
    await expect(
      extractZip(
        buildZip([
          { name: 'index.html', data: 'x' },
          { name: 'link', data: '/etc/passwd', mode: 0o120777 },
        ]),
        dest,
      ),
    ).rejects.toThrow(/Symbolic links/);
    await expect(extractZip(buildZip([{ name: 'page.html', data: 'x' }]), dest)).rejects.toThrow(
      /index.html/,
    );
    await expect(extractZip(Buffer.from('not a zip'), dest)).rejects.toThrow(/valid ZIP/);
  });

  it('replaces an earlier upload', async () => {
    const dest = path.join(dir(), 'l_4');
    await extractZip(
      buildZip([
        { name: 'index.html', data: 'v1' },
        { name: 'old.js', data: '1' },
      ]),
      dest,
    );
    await extractZip(buildZip([{ name: 'index.html', data: 'v2' }]), dest);
    expect(readFileSync(path.join(dest, 'index.html'), 'utf8')).toBe('v2');
    expect(existsSync(path.join(dest, 'old.js'))).toBe(false);
  });

  it('safeRelPath', () => {
    expect(safeRelPath('a/./b.html')).toBe('a/b.html');
    expect(safeRelPath('a\\b')).toBeNull();
    expect(safeRelPath('C:/x')).toBeNull();
    expect(safeRelPath('a/../b')).toBeNull();
  });
});
