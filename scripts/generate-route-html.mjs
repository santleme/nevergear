import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const productionOrigin = 'https://nevergear.vercel.app';

export const shareableRoutes = [
  {
    path: '/vision',
    output: 'vision.html',
    title: 'How Nevergear reads movement — Nevergear',
    description: 'Learn how Nevergear uses on-device pose tracking to turn body movement into sports controls.',
  },
  {
    path: '/papers',
    output: 'papers.html',
    title: 'Research library — Nevergear',
    description: 'Research and reading on computer vision, movement tracking, and body-controlled games.',
  },
  {
    path: '/product',
    output: 'product.html',
    title: 'Nevergear Sports Arena — Body-Controlled Sports',
    description: 'Play Athletics, Tennis, and Boxing with your body and a webcam. Motion tracking runs on your device.',
  },
  {
    path: '/app',
    output: 'app.html',
    title: 'Play Nevergear — Body-Controlled Sports',
    description: 'Enter the Nevergear Sports Arena and play with body-controlled movement.',
  },
  {
    path: '/papers/01',
    output: 'papers-01.html',
    title: 'Simulation and synthetic data for evaluating camera drawing systems — Nevergear',
    description: 'Simulated scenarios as a complement to real recordings, and how far they are useful.',
  },
  {
    path: '/papers/02',
    output: 'papers-02.html',
    title: 'Temporal performance in computer-vision-assisted drawing systems — Nevergear',
    description: 'The speed of the response and the continuity people perceive while drawing.',
  },
  {
    path: '/papers/03',
    output: 'papers-03.html',
    title: 'Experimental reproducibility in computer vision systems — Nevergear',
    description: 'Tracking models, data, and configurations so that a result can be repeated.',
  },
  {
    path: '/papers/04',
    output: 'papers-04.html',
    title: 'Accessibility in camera-assisted drawing systems — Nevergear',
    description: 'Who can use camera-assisted systems, in which contexts, and where barriers remain.',
  },
  {
    path: '/papers/05',
    output: 'papers-05.html',
    title: 'Quality and continuity in camera-assisted drawing systems — Nevergear',
    description: 'Connecting technical measures to what people perceive while drawing.',
  },
];

const escaped = (value) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function replaceRequired(html, pattern, replacement, field) {
  if (!pattern.test(html)) throw new Error(`index.html is missing the ${field} metadata slot`);
  return html.replace(pattern, replacement);
}

export function renderRouteHtml(template, route) {
  const canonicalUrl = `${productionOrigin}${route.path}`;
  let html = replaceRequired(template, /<title>[^<]*<\/title>/, `<title>${escaped(route.title)}</title>`, 'title');

  const metas = [
    ['name="description"', route.description],
    ['property="og:title"', route.title],
    ['property="og:description"', route.description],
    ['property="og:url"', canonicalUrl],
    ['name="twitter:title"', route.title],
    ['name="twitter:description"', route.description],
  ];

  for (const [selector, value] of metas) {
    const pattern = new RegExp(`(<meta ${selector} content=")[^"]*(" />)`);
    html = replaceRequired(html, pattern, `$1${escaped(value)}$2`, selector);
  }

  return replaceRequired(
    html,
    /(<link rel="canonical" href=")[^"]*(" \/>)/,
    `$1${escaped(canonicalUrl)}$2`,
    'canonical URL',
  );
}

async function generateRouteHtml() {
  const projectRoot = fileURLToPath(new URL('../', import.meta.url));
  const distDirectory = path.join(projectRoot, 'dist');
  const template = await readFile(path.join(distDirectory, 'index.html'), 'utf8');
  const routeDirectory = path.join(distDirectory, '__routes');
  await mkdir(routeDirectory, { recursive: true });

  await Promise.all(
    shareableRoutes.map(async (route) => {
      const html = renderRouteHtml(template, route);
      await writeFile(path.join(routeDirectory, route.output), html);
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await generateRouteHtml();
}
