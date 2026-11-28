import { mkdir, open, readFile, rename, chmod, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export const defaultDirectory = () => process.env.HEVY_CONFIG_DIR || join(homedir(), '.config', 'hevy-mcp');

export class Store {
  constructor(directory = defaultDirectory()) { this.directory = directory; }

  async initialize() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await chmod(this.directory, 0o700);
  }

  async read(name) {
    try { return JSON.parse(await readFile(join(this.directory, `${name}.json`), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }

  async write(name, value) {
    await this.initialize();
    const destination = join(this.directory, `${name}.json`);
    const temporary = `${destination}.${randomUUID()}.tmp`;
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(`${JSON.stringify(value, null, 2)}\n`);
      await file.sync();
      await file.close();
      await rename(temporary, destination);
    } finally {
      await file.close().catch(() => {});
      await unlink(temporary).catch(() => {});
    }
  }

  // Fail closed on a stale lock: retrying a consumed refresh token can lose access.
  async locked(name, task) {
    await this.initialize();
    const path = join(this.directory, `${name}.lock`);
    let lock;
    const deadline = Date.now() + 35_000;
    while (!lock) {
      try { lock = await open(path, 'wx', 0o600); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (Date.now() >= deadline) {
          throw new Error(`Hevy ${name} is busy. If a process crashed, stop all Hevy MCP processes and remove ${path}.`);
        }
        await delay(100);
      }
    }
    try { return await task(); }
    finally { await lock.close(); await unlink(path); }
  }
}
