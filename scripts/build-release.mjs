#!/usr/bin/env node
// Builds the release tarball the installer downloads: aft-<version>.tar.gz plus a .sha256 file.
//
//   node scripts/build-release.mjs [--version 1.2.3] [--out release] [--skip-build]
//
// The tarball holds compiled JS only (dist folders, the built admin SPA, SQL migrations, deploy files)
// and production node_modules. The web app's own npm deps are left out: the SPA is already bundled.
// Everything in it is plain JS, so one tarball runs on any Linux arch with Node 22.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = (arg('--version') ?? process.env.AFT_VERSION ?? rootPkg.version).replace(/^v/, '');
if (!/^\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`bad version: ${version}`);
  process.exit(1);
}
const outDir = path.resolve(root, arg('--out') ?? 'release');
const name = `aft-${version}`;
const stage = path.join(outDir, name);

const run = (cmd, cmdArgs, cwd = root) => execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit' });
const copy = (rel, to = rel) => {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) throw new Error(`missing ${rel} (did the build run?)`);
  fs.cpSync(src, path.join(stage, to), {
    recursive: true,
    filter: (p) => !/\.(test|spec)\.(js|d\.ts|js\.map)$/.test(p) && !p.endsWith('.tsbuildinfo'),
  });
};

if (!args.includes('--skip-build')) run('npm', ['run', 'build']);

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

// Server workspaces: package.json + dist. The web app ships as its built bundle only.
const serverWorkspaces = [
  'packages/shared',
  'packages/config',
  'packages/engine',
  'packages/geo',
  'packages/db',
  'apps/api',
  'apps/router',
  'apps/worker',
];
for (const ws of serverWorkspaces) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, ws, 'package.json'), 'utf8'));
  delete pkg.devDependencies;
  delete pkg.scripts;
  fs.mkdirSync(path.join(stage, ws), { recursive: true });
  fs.writeFileSync(path.join(stage, ws, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  copy(`${ws}/dist`);
}
copy('packages/db/migrations');
copy('apps/web/dist');
copy('deploy');
copy('clients');
if (fs.existsSync(path.join(root, 'README.md'))) copy('README.md');

const stagePkg = {
  name: rootPkg.name,
  version,
  private: true,
  type: 'module',
  workspaces: serverWorkspaces,
  engines: rootPkg.engines,
  overrides: rootPkg.overrides,
};
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(stagePkg, null, 2) + '\n');
// Start from the repo lockfile so versions match what CI tested; npm prunes the web and dev entries.
fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(stage, 'package-lock.json'));
run(
  'npm',
  ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'],
  stage,
);

fs.writeFileSync(path.join(stage, 'VERSION'), version + '\n');
let commit = '';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root }).toString().trim();
} catch {
  // not a git checkout
}
fs.writeFileSync(
  path.join(stage, 'BUILD_INFO'),
  `version=${version}\ncommit=${commit}\nbuilt=${new Date().toISOString()}\n`,
);

// Smoke check: every server entry point and workspace link must resolve.
for (const app of ['api', 'router', 'worker']) {
  if (!fs.existsSync(path.join(stage, 'apps', app, 'dist', 'main.js')))
    throw new Error(`missing apps/${app}/dist/main.js`);
}
run(
  'node',
  [
    '--input-type=module',
    '-e',
    "await import('@aft/db'); await import('@aft/geo'); console.log('release imports ok')",
  ],
  stage,
);

const tarball = path.join(outDir, `${name}.tar.gz`);
fs.rmSync(tarball, { force: true });
run('tar', ['-czf', tarball, '-C', outDir, name]);
const sha = createHash('sha256').update(fs.readFileSync(tarball)).digest('hex');
fs.writeFileSync(`${tarball}.sha256`, `${sha}  ${name}.tar.gz\n`);
fs.rmSync(stage, { recursive: true, force: true });

const mb = (fs.statSync(tarball).size / 1024 / 1024).toFixed(1);
console.log(`built ${path.relative(root, tarball)} (${mb} MB)\nsha256 ${sha}`);
