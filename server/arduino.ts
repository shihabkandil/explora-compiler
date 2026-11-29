import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

export function runCli(args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(cliPath(), args, {
      env: { ...process.env, ARDUINO_DIRECTORIES_USER: USER_DIR },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', (e) => resolve({ code: -1, out: String(e) }));
    child.on('close', (code) => resolve({ code: code ?? -1, out }));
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

async function doCompile(code: string): Promise<CompileResult> {
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 16);
  const dir = path.join(CACHE_DIR, hash);
  const hexFile = path.join(dir, 'out', 'sketch.ino.hex');
  if (existsSync(hexFile)) {
    return { ok: true, hex: await readFile(hexFile, 'utf8'), log: '', cached: true };
  }
  const sketchDir = path.join(dir, 'sketch');
  await mkdir(sketchDir, { recursive: true });
  await writeFile(path.join(sketchDir, 'sketch.ino'), code);
  const { code: exit, out } = await runCli([
    'compile', '--fqbn', FQBN, '--build-path', path.join(dir, 'build'),
    '--output-dir', path.join(dir, 'out'), sketchDir,
  ]);
  const log = cleanLog(out, sketchDir);
  if (exit !== 0 || !existsSync(hexFile)) return { ok: false, log };
  return { ok: true, hex: await readFile(hexFile, 'utf8'), log };
}
