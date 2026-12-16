import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import type { RouterEvent } from '@aft/db';

export type { RouterEvent } from '@aft/db';

/**
 * Append-only NDJSON queue in DATA_DIR/spill (docs/build/04 §9.3). The router appends to a
 * `.part` file and seals it into `.ndjson` every second; the worker loads sealed files.
 * Writes are synchronous appends, so a click is on disk before the response goes out.
 */
export class SpillWriter {
  private seq = 0;
  private current: string;
  private dirty = false;
  private timer: NodeJS.Timeout;

  constructor(
    private readonly dir: string,
    sealMs = 1000,
  ) {
    mkdirSync(dir, { recursive: true });
    this.current = this.nextName();
    this.timer = setInterval(() => this.seal(), sealMs);
    this.timer.unref();
  }

  private nextName(): string {
    return path.join(this.dir, `${Date.now()}-${process.pid}-${this.seq++}.part`);
  }

  write(ev: RouterEvent): void {
    appendFileSync(this.current, `${JSON.stringify(ev)}\n`);
    this.dirty = true;
  }

  /** Hands the current file to the worker. */
  seal(): void {
    if (!this.dirty) return;
    const done = this.current;
    this.current = this.nextName();
    this.dirty = false;
    try {
      if (statSync(done).size > 0) renameSync(done, done.replace(/\.part$/, '.ndjson'));
    } catch {
      /* nothing written */
    }
  }

  close(): void {
    clearInterval(this.timer);
    this.seal();
  }
}
