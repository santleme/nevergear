import { readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILD_INSTRUCTION = 'Run `npm run build:core` before invoking Vitest directly; `npm test` already does this.';
const BUILD_INPUT_FILES = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'packages/core/package.json',
  'packages/core/vite.config.ts',
  'packages/core/tsconfig.types.json',
] as const;

interface FileTimestamp {
  path: string;
  mtimeMs: number;
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function timestamps(directory: string): Promise<FileTimestamp[]> {
  const files = await listFiles(directory);
  return Promise.all(files.map(async (path) => ({ path, mtimeMs: (await stat(path)).mtimeMs })));
}

function newest(files: readonly FileTimestamp[]): FileTimestamp {
  return files.reduce((latest, file) => (file.mtimeMs > latest.mtimeMs ? file : latest));
}

function oldest(files: readonly FileTimestamp[]): FileTimestamp {
  return files.reduce((earliest, file) => (file.mtimeMs < earliest.mtimeMs ? file : earliest));
}

/**
 * Tests consume the built workspace package on purpose: they validate the same public artifact the
 * app would consume without the development source alias. That only works when the artifact is fresh.
 */
export async function assertCoreDistFresh(root: string): Promise<void> {
  const sourceDirectory = join(root, 'packages/core/src');
  const distDirectory = join(root, 'packages/core/dist');
  const sourceFiles = await timestamps(sourceDirectory);
  for (const input of BUILD_INPUT_FILES) {
    const path = join(root, input);
    try {
      sourceFiles.push({ path, mtimeMs: (await stat(path)).mtimeMs });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  let distFiles: FileTimestamp[];
  try {
    distFiles = await timestamps(distDirectory);
  } catch {
    throw new Error(`@nevergear/spatial-core dist is missing. ${BUILD_INSTRUCTION}`);
  }
  if (!distFiles.length) throw new Error(`@nevergear/spatial-core dist is empty. ${BUILD_INSTRUCTION}`);

  const latestSource = newest(sourceFiles);
  const earliestDist = oldest(distFiles);
  if (latestSource.mtimeMs <= earliestDist.mtimeMs) return;
  throw new Error(
    `@nevergear/spatial-core dist is stale: ${relative(root, latestSource.path)} is newer than ` +
      `${relative(root, earliestDist.path)}. ${BUILD_INSTRUCTION}`,
  );
}

/** Vitest global setup: runs once per invocation instead of in every test worker. */
export default function checkCoreDistFreshness(): Promise<void> {
  return assertCoreDistFresh(fileURLToPath(new URL('../', import.meta.url)));
}
