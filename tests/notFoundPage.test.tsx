// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { LangProvider } from '../src/i18n';
import NotFoundPage from '../src/pages/NotFoundPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | undefined;
let root: Root | undefined;

function renderNotFound(language: 'en' | 'pt') {
  localStorage.setItem('nevergear-lang', language);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() => {
    root!.render(createElement(MemoryRouter, null, createElement(LangProvider, null, createElement(NotFoundPage))));
  });
  return container;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
});

it('shows the English 404 view and a link home', () => {
  const page = renderNotFound('en');

  expect(page.querySelector('h1')?.textContent).toBe('Page not found');
  expect(page.querySelector('a[href="/"]')?.textContent).toBe('← Back to home');
});

it('shows the Portuguese 404 view and a link home', () => {
  const page = renderNotFound('pt');

  expect(page.querySelector('h1')?.textContent).toBe('Página não encontrada');
  expect(page.querySelector('a[href="/"]')?.textContent).toBe('← Voltar ao início');
});
