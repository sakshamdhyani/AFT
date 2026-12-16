import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ForbiddenError, ValidationError } from '@aft/config';
import { can } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import { folderRoot, loadEntity, newFolder } from '../entities/crud.js';
import { landings, offers, type EntityDef } from '../entities/defs.js';
import { extractZip, ZIP_LIMITS } from '../entities/zip.js';
import { getSetting, trackerOrigin } from './catalogue.js';
import { idParam } from './schemas.js';

interface FileNode {
  path: string;
  size: number;
}

async function walk(dir: string, base = ''): Promise<FileNode[]> {
  const out: FileNode[] = [];
  let names: Dirent[];
  try {
    names = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of names.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = base ? `${base}/${d.name}` : d.name;
    if (d.isDirectory()) out.push(...(await walk(path.join(dir, d.name), rel)));
    else if (d.isFile()) out.push({ path: rel, size: (await stat(path.join(dir, d.name))).size });
    if (out.length >= 5000) break;
  }
  return out;
}

/** Offer-link snippets to paste into a landing (docs/AFT-UI-spec.md §2.8 "Offer link"). */
export function offerLinkSnippets(host: string): Record<'html' | 'js' | 'php', string> {
  return {
    html: '<a href="{offer}">Go to offer</a>',
    js: [
      '<script>',
      '  // For landings hosted elsewhere: the tracker reads its token from the URL.',
      "  var t = new URLSearchParams(location.search).get('_token') || '';",
      `  document.write('<a href="${host}/?_lp=1&_token=' + encodeURIComponent(t) + '">Go to offer</a>');`,
      '</script>',
    ].join('\n'),
    php: [
      '<?php',
      "$token = isset($_GET['_token']) ? urlencode($_GET['_token']) : '';",
      `$offerUrl = '${host}/?_lp=1&_token=' . $token;`,
      '?>',
      '<a href="<?php echo htmlspecialchars($offerUrl); ?>">Go to offer</a>',
    ].join('\n'),
  };
}

/** ZIP upload, file tree, preview URL and snippets for local landings and offers. */
export const pagesRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  for (const def of [landings, offers] as EntityDef[]) {
    const base = `/${def.path}/:id`;
    const tags = [def.path];

    r.post(
      `${base}/upload`,
      { preValidation: requireAuth, schema: { tags, params: idParam } },
      async (req) => {
        const user = requireUser(req);
        const row = await loadEntity(deps, def, req.params.id, user);
        if (
          !can(user, 'update', def.section, {
            id: row.id,
            group_id: row.group_id,
            created_by: row.created_by,
          })
        )
          throw new ForbiddenError();
        if (!req.isMultipart())
          throw new ValidationError('Send the ZIP as multipart/form-data (field "file")');
        const file = await req.file({ limits: { fileSize: ZIP_LIMITS.maxZipBytes, files: 1 } });
        if (!file) throw new ValidationError('No file uploaded');
        const buf = await file.toBuffer().catch((e: { code?: string }) => {
          if (e.code === 'FST_REQ_FILE_TOO_LARGE')
            throw new ValidationError('The archive is larger than 50 MB');
          throw e;
        });
        const folder = (row.folder as string | null) ?? newFolder(def.table);
        const result = await extractZip(buf, path.join(folderRoot(deps, def.table), folder));
        const sha = createHash('sha256').update(buf).digest('hex');
        const after = await deps.pool.query(
          `update ${def.table} set type = 'local', folder = $2, archive_sha256 = $3, updated_at = now() where id = $1 returning *`,
          [row.id, folder, sha],
        );
        await audit(deps, req, {
          action: 'upload',
          resource: def.resource,
          resource_id: row.id,
          after: { folder, sha256: sha, files: result.files, skipped: result.skipped.length },
        });
        return { ...result, folder, sha256: sha, item: after.rows[0] };
      },
    );

    r.get(`${base}/files`, { preValidation: requireAuth, schema: { tags, params: idParam } }, async (req) => {
      const row = await loadEntity(deps, def, req.params.id, requireUser(req));
      if (!row.folder) return { items: [] };
      return { items: await walk(path.join(folderRoot(deps, def.table), String(row.folder))) };
    });

    r.get(
      `${base}/preview-url`,
      { preValidation: requireAuth, schema: { tags, params: idParam } },
      async (req) => {
        const row = await loadEntity(deps, def, req.params.id, requireUser(req));
        if (row.type === 'local') {
          if (!row.folder) return { url: null };
          const lp =
            def.table === 'offers' ? '/offer' : await getSetting(deps, 'main.lander_path', '/lander');
          return { url: `${trackerOrigin(deps, req)}${lp}/${row.folder}/` };
        }
        return { url: (row.url as string | null) ?? null };
      },
    );
  }

  r.get(
    '/landings/:id/snippets',
    { preValidation: requireAuth, schema: { tags: ['landings'], params: idParam } },
    async (req) => {
      await loadEntity(deps, landings, req.params.id, requireUser(req));
      return offerLinkSnippets(trackerOrigin(deps, req));
    },
  );
};
