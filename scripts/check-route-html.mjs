import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderRouteHtml, shareableRoutes } from './generate-route-html.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const distDirectory = path.join(projectRoot, 'dist');
const builtTemplate = await readFile(path.join(distDirectory, 'index.html'), 'utf8');

for (const route of shareableRoutes) {
  const generatedPath = path.join(distDirectory, '__routes', route.output);
  const generatedHtml = await readFile(generatedPath, 'utf8');
  const expectedHtml = renderRouteHtml(builtTemplate, route);
  assert.equal(generatedHtml, expectedHtml, `${route.path} metadata must be generated from the built HTML`);
  assert.ok(generatedHtml.includes(`<link rel="canonical" href="https://nevergear.vercel.app${route.path}" />`));
}

console.log(`Verified built metadata HTML for ${shareableRoutes.length} public routes.`);
