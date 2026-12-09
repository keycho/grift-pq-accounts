import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BIN = (name) => join(ROOT, 'bin', `${name}.mjs`);
export const tmp = () => mkdtempSync(join(tmpdir(), 'pq-accounts-test-'));
export const run = (name, args, opts = {}) => spawnSync(process.execPath, [BIN(name), ...args], { encoding: 'utf8', timeout: 60_000, ...opts, env: { ...process.env, PQ_RELAYER_KEY_FILE: '', ...(opts.env || {}) } });
// a fixed, public seed: test data, never a key for anything
export const SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
export const posix = process.platform !== 'win32';
