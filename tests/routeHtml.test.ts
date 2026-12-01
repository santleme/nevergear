import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { renderRouteHtml, shareableRoutes } from '../scripts/generate-route-html.mjs';

const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');

it('provides route-specific title, canonical URL, and social metadata for each shareable page', () => {
  for (const route of shareableRoutes) {
    const html = renderRouteHtml(template, route);
    const url = `https://nevergear.vercel.app${route.path}`;

    expect(html).toContain(`<title>${route.title}</title>`);
    expect(html).toContain(`<link rel="canonical" href="${url}" />`);
    expect(html).toContain(`<meta property="og:url" content="${url}" />`);
    expect(html).toContain(`<meta property="og:title" content="${route.title}" />`);
    expect(html).toContain(`<meta name="twitter:title" content="${route.title}" />`);
  }
});

it('escapes metadata values before writing them into HTML', () => {
  const html = renderRouteHtml(template, {
    path: '/papers/example',
    title: 'Test "title" & details',
    description: 'Less <more> & more',
  });

  expect(html).toContain('<title>Test &quot;title&quot; &amp; details</title>');
  expect(html).toContain('content="Less &lt;more&gt; &amp; more"');
});

it('rewrites every shareable route to its generated metadata page and redirects old article links', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));

  for (const route of shareableRoutes) {
    expect(config.rewrites).toContainEqual({
      source: route.path,
      destination: `/__routes/${route.output}`,
    });
  }

  for (let id = 1; id <= 5; id += 1) {
    const paddedId = String(id).padStart(2, '0');
    expect(config.redirects).toContainEqual({
      source: `/papers/${id}`,
      destination: `/papers/${paddedId}`,
      permanent: true,
    });
  }

  expect(config.routes).toContainEqual({ src: '/__routes/(.*)', status: 404 });
});
