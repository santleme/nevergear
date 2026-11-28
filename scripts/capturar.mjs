#!/usr/bin/env node
// Deterministic gameplay capture conductor. If Playwright reports a missing browser, run:
// npx playwright install chromium

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Random high port per run: other worktrees on this machine run their own vite dev
// servers, and a fixed port collided in practice. strictPort stays on so a rare
// collision still fails fast instead of silently capturing the wrong server.
const PORT = 5200 + Math.floor(Math.random() * 700);
const PNG_PREFIX = 'data:image/png;base64,';
const SPORTS = new Set(['athletics', 'tennis', 'boxing']);

const USAGE = `Usage: node scripts/capturar.mjs --sport=athletics --seed=7 --seconds=10 [--out=capturas/athletics]

Options:
  --sport     athletics, tennis, or boxing (default: athletics)
  --seed      numeric virtual-time seed (default: 7)
  --seconds   virtual capture length in seconds (default: 10)
  --out       output directory, resolved from the current working directory
`;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(error) {
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

function readOptions() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      sport: { type: 'string', default: 'athletics' },
      seed: { type: 'string', default: '7' },
      seconds: { type: 'string', default: '10' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: false,
  });
  if (values.help) {
    console.log(USAGE);
    return null;
  }
  if (!SPORTS.has(values.sport))
    throw new Error(`Unknown --sport=${values.sport}; expected athletics, tennis, or boxing`);
  const seed = Number(values.seed);
  if (!Number.isFinite(seed)) throw new Error(`Invalid --seed=${values.seed}; expected a finite number`);
  const seconds = Number(values.seconds);
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw new Error(`Invalid --seconds=${values.seconds}; expected a positive number`);
  const totalFrames = Math.round(seconds * 60);
  if (totalFrames < 1) throw new Error(`Invalid --seconds=${values.seconds}; too short for one frame`);
  const outDir = values.out ? path.resolve(process.cwd(), values.out) : path.join(repoRoot, 'capturas', values.sport);
  return { sport: values.sport, seed, seconds, totalFrames, outDir };
}

function startViteServer() {
  const viteBin = path.join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
  if (!existsSync(viteBin)) throw new Error(`vite executable not found at ${viteBin}; run npm ci first`);
  const child = spawn(viteBin, ['--port', String(PORT), '--strictPort'], {
    cwd: repoRoot,
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let spawnError;
  const append = (chunk) => {
    output = `${output}${chunk}`.slice(-12_000);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.on('error', (error) => {
    spawnError = error;
  });
  return { child, output: () => output, spawnError: () => spawnError };
}

function processExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitForVite(server) {
  const url = `http://localhost:${PORT}/scripts/capture/palco.html`;
  const deadline = Date.now() + 15_000;
  let lastError = 'no response yet';
  while (Date.now() < deadline) {
    const spawnError = server.spawnError();
    if (spawnError) throw new Error(`Could not start vite: ${errorMessage(spawnError)}`);
    if (processExited(server.child)) {
      throw new Error(`vite exited before serving the capture stage:\n${server.output()}`);
    }
    // A foreign process already bound to the port can answer the poll before this vite exits.
    // Only the child that reports its own Local URL is the server this script started.
    if (!server.output().includes('Local:')) {
      lastError = 'vite is starting';
      await delay(150);
      continue;
    }
    try {
      const response = await fetch(url);
      if (response.status === 200) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = errorMessage(error);
    }
    await delay(150);
  }
  throw new Error(`vite did not answer ${url} within 15s (${lastError})\n${server.output()}`);
}

async function stopVite(child) {
  if (processExited(child)) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const timedOut = await Promise.race([exited.then(() => false), delay(2_000).then(() => true)]);
  if (!timedOut || processExited(child)) return;
  const killed = once(child, 'exit');
  child.kill('SIGKILL');
  await killed;
}

async function launchChromium() {
  try {
    return await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  } catch (error) {
    const message = errorMessage(error);
    if (/executable doesn't exist|playwright install|browser has not been installed/i.test(message)) {
      throw new Error(`Playwright Chromium is not installed. Run: npx playwright install chromium\n\n${message}`);
    }
    throw error;
  }
}

async function prepareOutput(outDir) {
  await mkdir(outDir, { recursive: true });
  const staleFrames = (await readdir(outDir)).filter((name) => /^frame-\d{5}\.png$/.test(name));
  await Promise.all(staleFrames.map((name) => unlink(path.join(outDir, name))));
}

function decodePng(dataUrl) {
  if (!dataUrl.startsWith(PNG_PREFIX))
    throw new Error(`Frame drain returned a non-PNG data URL: ${dataUrl.slice(0, 80)}`);
  return Buffer.from(dataUrl.slice(PNG_PREFIX.length), 'base64');
}

async function capture(options) {
  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ viewport: { width: 1320, height: 800 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const pageProblems = [];
    page.on('pageerror', (error) => pageProblems.push(errorMessage(error)));
    page.on('console', (message) => {
      if (message.type() === 'error') pageProblems.push(message.text());
    });

    const url = `http://localhost:${PORT}/scripts/capture/palco.html?sport=${options.sport}&seed=${options.seed}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    try {
      await page.waitForFunction(() => window.palco?.ready || window.palco?.error, null, {
        timeout: 30_000,
        // The stage owns requestAnimationFrame, so Playwright cannot use its default rAF polling here.
        polling: 100,
      });
    } catch (error) {
      throw new Error(`The capture stage did not become ready: ${errorMessage(error)}\n${pageProblems.join('\n')}`);
    }
    const bootError = await page.evaluate(() => window.palco?.error);
    if (bootError) throw new Error(`The capture stage failed to boot:\n${bootError}`);

    await prepareOutput(options.outDir);
    let written = 0;
    while (written < options.totalFrames) {
      const batch = Math.min(60, options.totalFrames - written);
      let dataUrls;
      try {
        dataUrls = await page.evaluate((count) => {
          window.palco.pump(count);
          return window.palco.drain();
        }, batch);
      } catch (error) {
        throw new Error(
          `pump/drain failed after ${written} frames: ${errorMessage(error)}\n${pageProblems.join('\n')}`,
        );
      }
      if (dataUrls.length !== batch) {
        throw new Error(`Frame count mismatch after ${written} frames: pumped ${batch}, drained ${dataUrls.length}`);
      }
      for (const dataUrl of dataUrls) {
        const name = `frame-${String(written).padStart(5, '0')}.png`;
        await writeFile(path.join(options.outDir, name), decodePng(dataUrl));
        written += 1;
        if (written % 300 === 0) console.log(`capture progress: ${written}/${options.totalFrames} frames`);
      }
    }

    const stats = await page.evaluate(() => window.palco.stats());
    console.log(`captured ${written} PNG frames to ${options.outDir}`);
    console.log(`virtual clock: ${stats.virtualMs.toFixed(1)} ms; pumped frames: ${stats.framesPumped}`);
  } finally {
    await browser.close();
  }
}

async function main() {
  const options = readOptions();
  if (!options) return;
  const server = startViteServer();
  try {
    await waitForVite(server);
    await capture(options);
  } finally {
    await stopVite(server.child);
  }
}

main().catch((error) => {
  console.error(`capture failed: ${errorMessage(error)}`);
  process.exitCode = 1;
});
