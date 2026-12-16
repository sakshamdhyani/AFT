// Starts api, router, worker and web together with prefixed output. No Docker:
// PostgreSQL and Redis must already be running natively (npm run check:services).
import { spawn } from 'node:child_process';

const apps = [
  ['api', '\x1b[32m'],
  ['router', '\x1b[36m'],
  ['worker', '\x1b[35m'],
  ['web', '\x1b[33m'],
];
const children = [];

for (const [name, color] of apps) {
  const child = spawn('npm', ['run', 'dev', '-w', `@aft/${name}`], { shell: true, env: process.env });
  children.push(child);
  const prefix = `${color}[${name}]\x1b[0m `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) out.write(prefix + l + '\n');
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => console.log(`${prefix}exited with code ${code}`));
}

const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
