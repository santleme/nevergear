// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import VisionPage from '../src/pages/VisionPage';
import { LangProvider } from '../src/i18n';

const gearState = vi.hoisted(() => ({ throwOnRender: false }));
vi.mock('../src/components/VisionNerveGear', () => ({
  default: () => {
    if (gearState.throwOnRender) throw new Error('chunk exploded');
    return <div data-testid="vision-nervegear-lazy" />;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  gearState.throwOnRender = false;
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

async function renderPage() {
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList);
  localStorage.setItem('nevergear-lang', 'pt');
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  await act(async () => root.render(<LangProvider><VisionPage /></LangProvider>));
  await act(async () => Promise.resolve());
  return { mount, root };
}

it('lazy-loads the NerveGear in the portrait slot', async () => {
  const { mount, root } = await renderPage();
  expect(mount.querySelector('[data-testid="vision-nervegear-lazy"]')).not.toBeNull();
  expect(mount.querySelector('.vision-portrait')).toBeNull();
  await act(async () => root.unmount());
});

it('keeps the editorial Vision copy alive if the 3D chunk fails', async () => {
  gearState.throwOnRender = true;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { mount, root } = await renderPage();
  expect(mount.querySelector('.vision-gear-fallback')).not.toBeNull();
  expect(mount.textContent).toContain('O controle é só');
  expect(mount.textContent).toContain('Nevergear transforma esse gesto');
  await act(async () => root.unmount());
});
