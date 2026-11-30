import { lazy, Suspense, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useEnterArena } from '../app/useEnterArena';
import ConstructionSign from '../components/ConstructionSign';
import LocalErrorBoundary from '../components/LocalErrorBoundary';
import type { ProductHandStageHandle } from '../components/ProductHandStage';
import { useLang } from '../i18n';

const loadProductHandStage = () => import('../components/ProductHandStage');

export default function ProductPage() {
  const { tr } = useLang();
  const handStage = useRef<ProductHandStageHandle>(null);
  const [stageLoadAttempt, setStageLoadAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: stageLoadAttempt intentionally resets the failed lazy boundary.
  const ProductHandStage = useMemo(() => lazy(loadProductHandStage), [stageLoadAttempt]);
  const enterArena = useEnterArena(() => handStage.current?.shutdown());

  return (
    <main className="product-page" id="page-content">
      <section className="product-content">
        <div className="uc-row">
          <ConstructionSign />
          <Link
            className="product-status product-emerge group"
            style={{ '--emerge': 300 } as CSSProperties}
            to="/app"
            onClick={enterArena}
            aria-label={tr('Em construção. Abrir a arena Nevergear.', 'Under construction. Open the Nevergear arena.')}
          >
            <span className="status-dot" />
            {tr('em construção', 'under construction')}
            <span className="status-arrow" aria-hidden="true">
              ↗
            </span>
          </Link>
          <ConstructionSign />
        </div>
        <figure className="construction-art">
          <LocalErrorBoundary
            key={stageLoadAttempt}
            label="Failed to load the product hand stage"
            fallback={
              <div className="hand-stage-fallback" role="alert">
                <p>{tr('Não foi possível carregar a mão em 3D.', 'The 3D hand could not be loaded.')}</p>
                <button
                  type="button"
                  className="article-retry"
                  onClick={() => setStageLoadAttempt((attempt) => attempt + 1)}
                >
                  {tr('Tentar novamente', 'Try again')}
                </button>
              </div>
            }
          >
            <Suspense fallback={<div className="construction-ascii-canvas" aria-hidden="true" />}>
              <ProductHandStage ref={handStage} />
            </Suspense>
          </LocalErrorBoundary>
        </figure>
        <h1 className="product-headline product-emerge" style={{ '--emerge': 900 } as CSSProperties}>
          {tr('Do primeiro passo', 'From the first step')}
          <br />
          <em>{tr('ao próximo recorde.', 'to the next record.')}</em>
        </h1>
        <p className="product-description product-emerge" style={{ '--emerge': 1500 } as CSSProperties}>
          {tr(
            'Estamos construindo uma arena arcade no navegador, controlada pelo corpo. Atletismo, boxe e tênis começam no seu movimento; o que a arena pode se tornar ainda está sendo construído.',
            'We are building an arcade arena in the browser, controlled by your body. Athletics, boxing and tennis start with your movement; what the arena can become is still being built.',
          )}
        </p>

        <Link className="vision-cta product-emerge" style={{ '--emerge': 2100 } as CSSProperties} to="/vision">
          {tr('Leia a visão', 'Read the vision')} <span aria-hidden="true">↗</span>
        </Link>
      </section>
    </main>
  );
}
