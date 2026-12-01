import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { domAnimation, LazyMotion, m } from 'motion/react';
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterArrival } from '../lib/arrival';
import { drafts } from '../data/papers';
import DrawTip from '../components/DrawTip';
import Intro from '../components/Intro';
import LocalErrorBoundary from '../components/LocalErrorBoundary';
import SiteFooter from '../components/SiteFooter';
import ScrollbarControl from '../components/ScrollbarControl';
import SiteHeader from '../components/SiteHeader';
import HomePage from '../pages/HomePage';
import NotFoundPage from '../pages/NotFoundPage';
import ArenaShell from '../components/ArenaShell';
import { SiteHandProvider, useSiteHand } from './SiteHandContext';
import { useLang } from '../i18n';

// Loaded only once the camera is asked for, so Three.js stays out of the initial bundle.
const SiteAsciiHand = lazy(() => import('../components/SiteAsciiHand'));
const SiteMiiPlaza = lazy(() => import('../components/SiteMiiPlaza'));

const FOOTER_ROUTES = /^\/(vision|papers|product)?\/?$/;
const MINIMAL_FOOTER_ROUTES = /^\/(vision|papers)\/?$/;

export default function App() {
  const location = useLocation();
  const { tr } = useLang();
  const [productRefresh, setProductRefresh] = useState(0);
  const [articleLoadAttempt, setArticleLoadAttempt] = useState(0);
  const [routeLoadAttempt, setRouteLoadAttempt] = useState(0);
  // Recreate lazy route modules on retry so a rejected page chunk can be requested again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: routeLoadAttempt intentionally resets the failed lazy routes.
  const { PapersPage, ProductPage, VisionPage } = useMemo(
    () => ({
      PapersPage: lazy(() => import('../pages/PapersPage')),
      ProductPage: lazy(() => import('../pages/ProductPage')),
      VisionPage: lazy(() => import('../pages/VisionPage')),
    }),
    [routeLoadAttempt],
  );
  // Recreate lazy() on retry so a rejected import can be requested again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: articleLoadAttempt intentionally resets the failed lazy boundary.
  const ArticlePage = useMemo(() => lazy(() => import('../pages/ArticlePage')), [articleLoadAttempt]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.body.classList.toggle('home-scroll', location.pathname === '/');
  }, [location.pathname]);

  const routePath = location.pathname.replace(/\/+$/, '') || '/';
  const articleNumber = routePath.match(/^\/papers\/(\d{1,2})$/)?.[1]?.padStart(2, '0');
  const article = drafts.find((draft) => draft.n === articleNumber);
  const routeTitle = article
    ? `${tr(article.title, article.en.title)} — Nevergear`
    : routePath === '/vision'
      ? tr('Como o Nevergear lê movimento — Nevergear', 'How Nevergear reads movement — Nevergear')
      : routePath === '/papers'
        ? tr('Biblioteca de pesquisa — Nevergear', 'Research library — Nevergear')
        : routePath === '/product'
          ? tr(
              'Arena esportiva Nevergear — Esportes controlados pelo corpo',
              'Nevergear Sports Arena — Body-Controlled Sports',
            )
          : routePath === '/app'
            ? tr('Arena esportiva Nevergear — Arena', 'Nevergear Sports — Arena')
            : routePath === '/'
              ? tr('Nevergear — Arena de esportes controlados pelo corpo', 'Nevergear — Body-Controlled Sports Arena')
              : tr('Página não encontrada — Nevergear', 'Page not found — Nevergear');

  useEffect(() => {
    document.title = routeTitle;
  }, [routeTitle]);

  const inArena = /^\/app\/?$/.test(location.pathname); // The arena route is /app.
  // Play the intro on each page load, but not during internal navigation or inside the arena.
  const [introOpen, setIntroOpen] = useState(() => !/^\/app\/?$/.test(location.pathname));

  // Mount the WebGL Mii plaza only after the return transition from the arena finishes.
  const [plazaReady, setPlazaReady] = useState(false);
  useEffect(() => {
    if (inArena) {
      setPlazaReady(false);
      return;
    }
    return afterArrival(() => setPlazaReady(true));
  }, [inArena]);

  return (
    <LazyMotion features={domAnimation}>
      <SiteHandProvider inArena={inArena}>
        {introOpen && <Intro onDone={() => setIntroOpen(false)} />}
        {!inArena && <DrawTip />}
        {!inArena && (
          <SiteHeader
            onRepeatProduct={() => {
              setProductRefresh((revision) => revision + 1);
              window.scrollTo({ top: 0, behavior: 'instant' });
            }}
          />
        )}
        <m.div
          className="route-transition"
          key={location.pathname}
          initial={false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: 'easeOut' }}
        >
          <RouteLoadBoundary
            key={`${location.pathname}:${routeLoadAttempt}`}
            onRetry={() => setRouteLoadAttempt((attempt) => attempt + 1)}
          >
            <Suspense fallback={<RouteLoading />}>
              <Routes location={location}>
                <Route path="/" element={<HomePage />} />
                <Route path="/vision" element={<VisionPage />} />
                <Route path="/papers" element={<PapersPage />} />
                <Route
                  path="/papers/:n"
                  element={
                    <ArticleLoadBoundary
                      key={`${location.pathname}:${articleLoadAttempt}`}
                      onRetry={() => setArticleLoadAttempt((attempt) => attempt + 1)}
                    >
                      <Suspense fallback={<ArticleLoading />}>
                        <ArticlePage />
                      </Suspense>
                    </ArticleLoadBoundary>
                  }
                />
                <Route path="/product" element={<ProductPage key={productRefresh} />} />
                <Route path="/app" element={<ArenaShell />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
              {/* One footer for the site's top-level pages (compact on vision and papers); inside Suspense so it never shows above a loading page. */}
              {FOOTER_ROUTES.test(location.pathname) && (
                <SiteFooter variant={MINIMAL_FOOTER_ROUTES.test(location.pathname) ? 'minimal' : 'full'} />
              )}
            </Suspense>
          </RouteLoadBoundary>
        </m.div>
        {!inArena && <ScrollbarControl />}
        {!inArena && !introOpen && plazaReady && (
          <LocalErrorBoundary label="Failed to load the Mii plaza" fallback={null}>
            <Suspense fallback={null}>
              <SiteMiiPlaza />
            </Suspense>
          </LocalErrorBoundary>
        )}
        {!inArena && <SiteHandControls />}
      </SiteHandProvider>
    </LazyMotion>
  );
}

/** The 3D hand pointer and camera switch for every site page: hover and pinch-click, hold a fist to go back. */
function SiteHandControls() {
  const { tr } = useLang();
  const { camera, stopCamera } = useSiteHand();
  const navigate = useNavigate();
  const onProduct = /^\/product\/?$/.test(useLocation().pathname);
  const back = useCallback(() => {
    // react-router numbers the entries it created; at 0, going back would leave the site.
    if (window.history.state?.idx > 0) navigate(-1);
  }, [navigate]);
  if (camera === 'off') return null;
  return (
    <>
      <LocalErrorBoundary label="Failed to load the site hand" fallback={null}>
        <Suspense fallback={null}>
          <SiteAsciiHand onProduct={onProduct} onBack={back} />
        </Suspense>
      </LocalErrorBoundary>
      {/* /product has its own camera button under the stage. */}
      {!onProduct && (
        <button type="button" className="product-status site-camera-off" onClick={stopCamera}>
          <span className={camera === 'on' ? 'status-dot is-live' : 'status-dot'} />
          {tr('Desligar câmera', 'Turn camera off')}
        </button>
      )}
    </>
  );
}

function RouteLoading() {
  const { tr } = useLang();
  return (
    <main className="route-loading" id="page-content" role="status">
      {tr('Carregando página…', 'Loading page…')}
    </main>
  );
}

function RouteFailed({ onRetry }: { onRetry: () => void }) {
  const { tr } = useLang();
  return (
    <main className="route-loading" id="page-content">
      <div>
        <p role="alert">{tr('Não foi possível carregar esta página.', 'This page could not be loaded.')}</p>
        <button className="article-retry" type="button" onClick={onRetry}>
          {tr('Tentar novamente', 'Try again')}
        </button>
      </div>
    </main>
  );
}

class RouteLoadBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Failed to load site route', error, info);
  }

  render() {
    if (this.state.failed) return <RouteFailed onRetry={this.props.onRetry} />;
    return this.props.children;
  }
}

function ArticleLoading() {
  const { tr } = useLang();
  return (
    <main className="article" id="page-content" aria-live="polite">
      <p>{tr('Carregando artigo…', 'Loading article…')}</p>
    </main>
  );
}

function ArticleFailed({ onRetry }: { onRetry: () => void }) {
  const { tr } = useLang();
  return (
    <main className="article" id="page-content">
      <Link className="article-back" to="/papers">
        ← papers
      </Link>
      <p role="alert">{tr('Não foi possível carregar este artigo.', 'This article could not be loaded.')}</p>
      <button className="article-retry" type="button" onClick={onRetry}>
        {tr('Tentar novamente', 'Try again')}
      </button>
    </main>
  );
}

class ArticleLoadBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Failed to load article', error, info);
  }

  render() {
    if (this.state.failed) {
      return <ArticleFailed onRetry={this.props.onRetry} />;
    }
    return this.props.children;
  }
}
