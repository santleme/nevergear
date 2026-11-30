import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertCoreDistFresh } from '../scripts/check-core-dist-freshness';

async function writeTimed(path: string, text: string, mtimeMs: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  const at = new Date(mtimeMs);
  await utimes(path, at, at);
}

describe('spatial-core dist freshness gate', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'core-freshness-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('fails before tests when the package dist is missing', async () => {
    await writeTimed(join(root, 'packages/core/src/index.ts'), 'export {}', 1_000);

    await expect(assertCoreDistFresh(root)).rejects.toThrow('npm run build:core');
  });

  it('fails when any core source is newer than the oldest dist output', async () => {
    await writeTimed(join(root, 'packages/core/src/index.ts'), 'export {}', 1_000);
    await writeTimed(join(root, 'packages/core/src/providers/poseClient.ts'), 'export {}', 4_000);
    await writeTimed(join(root, 'packages/core/dist/index.js'), 'export {}', 2_000);
    await writeTimed(join(root, 'packages/core/dist/index.d.ts'), 'export {}', 3_000);

    await expect(assertCoreDistFresh(root)).rejects.toThrow('packages/core/src/providers/poseClient.ts');
    await expect(assertCoreDistFresh(root)).rejects.toThrow('npm run build:core');
  });

  it('fails when a core build input is newer than the dist output', async () => {
    await writeTimed(join(root, 'packages/core/src/index.ts'), 'export {}', 1_000);
    await writeTimed(join(root, 'packages/core/vite.config.ts'), 'export {}', 4_000);
    await writeTimed(join(root, 'packages/core/dist/index.js'), 'export {}', 2_000);
    await writeTimed(join(root, 'packages/core/dist/index.d.ts'), 'export {}', 3_000);

    await expect(assertCoreDistFresh(root)).rejects.toThrow('packages/core/vite.config.ts');
    await expect(assertCoreDistFresh(root)).rejects.toThrow('npm run build:core');
  });

  it('passes when every dist output is newer than every core source', async () => {
    await writeTimed(join(root, 'packages/core/src/index.ts'), 'export {}', 1_000);
    await writeTimed(join(root, 'packages/core/src/providers/poseClient.ts'), 'export {}', 2_000);
    await writeTimed(join(root, 'packages/core/dist/index.js'), 'export {}', 3_000);
    await writeTimed(join(root, 'packages/core/dist/index.d.ts'), 'export {}', 4_000);

    await expect(assertCoreDistFresh(root)).resolves.toBeUndefined();
  });
});
