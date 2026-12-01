import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSketch } from './sketchGuard';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.build-cache');
export const USER_DIR = path.join(ROOT, '.arduino-user');
export const FQBN = 'arduino:avr:nano';
export const LIBRARIES = [
  'IRremote@4.4.1', 'rc-switch@2.6.4', 'Servo@1.2.2', 'Keypad@3.1.1', 'Stepper@1.1.3',
  'LiquidCrystal I2C@1.1.2', 'Adafruit SSD1306@2.5.13', 'Adafruit NeoPixel@1.12.3', 'LedControl@1.0.6', 'DHT sensor library@1.4.6',
];

const BUNDLED_CLI = '/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources/arduino-cli';

export function cliPath(): string {
  if (process.env.ARDUINO_CLI) return process.env.ARDUINO_CLI;
  if (existsSync(BUNDLED_CLI)) return BUNDLED_CLI;
  return 'arduino-cli';
}

export interface CompileResult {
  ok: boolean;
  hex?: string;
  log: string;
  cached?: boolean;
}

/** A compile that runs longer than this is stopped (so one program can't block everyone). */
export const COMPILE_TIMEOUT_MS = 120_000;
const MAX_LOG = 20_000;

/**
 * Only what the compiler needs: never the server's own secrets (COMPILER_KEY and friends),
 * so nothing a program does at compile time can find them in its environment.
 */
function compilerEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ARDUINO_DIRECTORIES_USER: USER_DIR };
  for (const k of ['PATH', 'HOME', 'TMPDIR', 'LANG']) if (process.env[k]) env[k] = process.env[k];
  return env;
}

export function runCli(args: string[], timeoutMs = COMPILE_TIMEOUT_MS): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    // Its own process group, so a timeout stops the compiler and everything it started.
    const child = spawn(cliPath(), args, { env: compilerEnv(), detached: true });
    let out = '';
    const add = (d: Buffer) => {
      if (out.length < MAX_LOG) out += d;
    };
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
      resolve({ code: -1, out: out + '\nThe compile took too long and was stopped.' });
    }, timeoutMs);
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out: String(e) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out: out.slice(0, MAX_LOG) });
    });
  });
}

/** Strip absolute build paths so error messages read like "sketch.ino:12: error". */
function cleanLog(log: string, dir: string): string {
  return log.split(dir + path.sep).join('').split(dir).join('');
}

let queue: Promise<unknown> = Promise.resolve();

/** Compile an Arduino sketch for the Nano. Results are cached by source hash. Calls are serialised. */
export function compileSketch(code: string): Promise<CompileResult> {
  const job = queue.then(() => doCompile(code));
  queue = job.catch(() => undefined);
  return job;
}

/** How many compiled programs are kept for instant re-runs. */
const CACHE_KEEP = 300;

async function doCompile(code: string): Promise<CompileResult> {
  const refused = checkSketch(code);
  if (refused) return { ok: false, log: refused };
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 32);
  const dir = path.join(CACHE_DIR, hash);
  const hexFile = path.join(dir, 'out', 'sketch.ino.hex');
  if (existsSync(hexFile)) {
    return { ok: true, hex: await readFile(hexFile, 'utf8'), log: '', cached: true };
  }
  const sketchDir = path.join(dir, 'sketch');
  await mkdir(sketchDir, { recursive: true });
  await writeFile(path.join(sketchDir, 'sketch.ino'), code);
  try {
    const { code: exit, out } = await runCli([
      'compile', '--fqbn', FQBN, '--build-path', path.join(dir, 'build'),
      '--output-dir', path.join(dir, 'out'), sketchDir,
    ]);
    const log = cleanLog(out, sketchDir);
    if (exit !== 0 || !existsSync(hexFile)) {
      await rm(dir, { recursive: true, force: true });
      return { ok: false, log };
    }
    return { ok: true, hex: await readFile(hexFile, 'utf8'), log };
  } finally {
    // Keep only the .hex: build folders are megabytes each.
    await rm(path.join(dir, 'build'), { recursive: true, force: true });
    await rm(sketchDir, { recursive: true, force: true });
    await pruneCache().catch(() => {});
  }
}

/** Forget the oldest compiled programs beyond CACHE_KEEP, so the disk can't fill up. */
async function pruneCache() {
  const names = await readdir(CACHE_DIR);
  if (names.length <= CACHE_KEEP) return;
  const aged = await Promise.all(names.map(async (n) => ({ n, t: (await stat(path.join(CACHE_DIR, n))).mtimeMs })));
  aged.sort((a, b) => a.t - b.t);
  for (const { n } of aged.slice(0, aged.length - CACHE_KEEP)) await rm(path.join(CACHE_DIR, n), { recursive: true, force: true });
}
