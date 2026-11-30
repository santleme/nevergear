// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { papers } from '../src/data/papers';
import { LangProvider, useLang } from '../src/i18n';
import ArticlePage from '../src/pages/ArticlePage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function ArticleLangToggle() {
  const { lang, setLang } = useLang();
  return createElement(
    'button',
    { type: 'button', 'data-testid': 'toggle-lang', onClick: () => setLang(lang === 'pt' ? 'en' : 'pt') },
    lang,
  );
}

it("labels our drafts with their own names, never with another author's work", () => {
  localStorage.setItem('nevergear-lang', 'pt');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const page = createElement(
    Routes,
    null,
    createElement(Route, { path: '/papers/:n', element: createElement(ArticlePage) }),
  );
  act(() =>
    root.render(
      createElement(LangProvider, null, createElement(MemoryRouter, { initialEntries: ['/papers/01'] }, page)),
    ),
  );
  const nav = container.querySelector('.article-nav')!.textContent;
  expect(nav).toContain('02 tempo de resposta');
  expect(nav).not.toContain(papers[1]!.short);
  act(() => root.unmount());
});

it('loads and renders the selected article module asynchronously', async () => {
  localStorage.setItem('nevergear-lang', 'pt');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const page = createElement(
    Routes,
    null,
    createElement(Route, { path: '/papers/:n', element: createElement(ArticlePage) }),
  );
  act(() =>
    root.render(
      createElement(LangProvider, null, createElement(MemoryRouter, { initialEntries: ['/papers/01'] }, page)),
    ),
  );

  expect(container.querySelector('[role="status"]')?.textContent).toContain('Carregando artigo');
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(container.querySelector('article')?.textContent).toContain('Simulação como complemento');
  act(() => root.unmount());
});

it('sends every external reference to its publication', () => {
  for (const paper of papers)
    expect(paper.externalUrl).toMatch(/^https:\/\/(arxiv\.org|doi\.org|www\.degruyter\.com)\//);
});

it('resets the citation return button when navigating to another article route', async () => {
  localStorage.setItem('nevergear-lang', 'pt');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const page = createElement(
    Routes,
    null,
    createElement(Route, { path: '/papers/:n', element: createElement(ArticlePage) }),
  );
  try {
    act(() =>
      root.render(
        createElement(LangProvider, null, createElement(MemoryRouter, { initialEntries: ['/papers/01'] }, page)),
      ),
    );
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    const citation = container.querySelector('a[href^="#referencia-"]') as HTMLAnchorElement | null;
    expect(citation).not.toBeNull();
    act(() => {
      citation!.click();
    });
    expect(container.querySelector('.article-return')).not.toBeNull();

    const nextArticleLink = container.querySelector('.article-nav a[href="/papers/02"]') as HTMLAnchorElement | null;
    expect(nextArticleLink).not.toBeNull();
    act(() => {
      nextArticleLink!.click();
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    expect(container.querySelector('.article-return')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('does not revive stale citation return buttons across PT -> EN -> PT language switches', async () => {
  localStorage.setItem('nevergear-lang', 'pt');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const page = createElement(
    Routes,
    null,
    createElement(Route, { path: '/papers/:n', element: createElement(ArticlePage) }),
  );
  try {
    act(() =>
      root.render(
        createElement(
          LangProvider,
          null,
          createElement(ArticleLangToggle),
          createElement(MemoryRouter, { initialEntries: ['/papers/01'] }, page),
        ),
      ),
    );
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    const citation = container.querySelector('a[href^="#referencia-"]') as HTMLAnchorElement | null;
    expect(citation).not.toBeNull();
    act(() => {
      citation!.click();
    });
    expect(container.querySelector('.article-return')).not.toBeNull();

    const toggle = container.querySelector('[data-testid="toggle-lang"]') as HTMLButtonElement;
    act(() => {
      toggle.click();
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(container.querySelector('.article-return')).toBeNull();

    act(() => {
      toggle.click();
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(container.querySelector('.article-return')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
