// biome-ignore-all lint/suspicious/noArrayIndexKey: Markdown is parsed in fixed source order; positional keys preserve document positions.
// biome-ignore-all lint/a11y/noNoninteractiveTabindex: Article tables are focusable for keyboard scrolling when they overflow.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { drafts, type Draft } from '../data/papers';
import { useLang, type Lang } from '../i18n';
import { buildPdf, markdownToPdfBlocks } from '../lib/pdf';

// Markdown modules load on demand so opening one article does not fetch the others.
type ArticleLoader = () => Promise<string>;
const sources = import.meta.glob<string>('../data/articles-pt/[0-9][0-9]-*.md', {
  query: '?raw',
  import: 'default',
});
const englishSources = import.meta.glob<string>('../data/articles-en/*.md', { query: '?raw', import: 'default' });
function articleId(path: string): string {
  return path.split('/').pop()?.slice(0, 2) ?? '';
}
const englishArticles = new Map<string, ArticleLoader>(
  Object.entries(englishSources).map(([path, load]) => [articleId(path), load] as const),
);
const articles = new Map<string, ArticleLoader>(
  Object.entries(sources).map(([path, load]) => [articleId(path), load] as const),
);
const fileNames = new Map(
  Object.keys(sources).map((path) => {
    const file = path.split('/').pop() ?? '';
    return [file.slice(0, 2), file];
  }),
);

const t = (lang: Lang, pt: string, en: string) => (lang === 'pt' ? pt : en);

interface ArticleRenderContext {
  lang: Lang;
  onJump: (source: HTMLElement) => void;
}

/** Build and download the full article PDF in its current language without leaving the page. */
function downloadArticle(id: string, title: string, markdown: string, english: boolean) {
  const blob = buildPdf(title, markdownToPdfBlocks(markdown));
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = (fileNames.get(id) ?? `artigo-${id}.md`).replace(/\.md$/, english ? '-en.pdf' : '.pdf');
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const figuresPt = import.meta.glob<string>('../data/articles-pt/figures/*.svg', {
  query: '?url',
  import: 'default',
  eager: true,
});
const figuresEn = import.meta.glob<string>('../../docs/research/figures/en/*.svg', {
  query: '?url',
  import: 'default',
  eager: true,
});

function referenceNumbers(value: string): number[] {
  return value.split(/,\s*/).flatMap((part) => {
    const range = part.match(/^(\d+)\s*[–-]\s*(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      return end >= start && end - start < 100 ? Array.from({ length: end - start + 1 }, (_, i) => start + i) : [];
    }
    return /^\d+$/.test(part) ? [Number(part)] : [];
  });
}

function goToReference(number: number, source: HTMLElement, onJump: (source: HTMLElement) => void) {
  onJump(source);
  const target = document.getElementById(`referencia-${number}`);
  const section = target?.closest('details');
  if (section) section.open = true;
}

function shortUrl(value: string): string {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, '');
    const path = decodeURI(url.pathname);
    const suffix = path === '/' ? '' : path;
    const label = `${host}${suffix}`;
    return label.length > 55 ? `${label.slice(0, 52)}…` : label;
  } catch {
    return value;
  }
}

// The glossary only annotates terms found in the Portuguese article sources.
const glossary: Record<string, { description: string; url: string }> = {
  oclusão: {
    description: 'Quando um objeto encobre total ou parcialmente outro.',
    url: 'https://pt.wikipedia.org/wiki/Oclus%C3%A3o_(computa%C3%A7%C3%A3o_gr%C3%A1fica)',
  },
  rastreamento: {
    description: 'Acompanhamento da posição ou identidade de um objeto ao longo do tempo.',
    url: 'https://en.wikipedia.org/wiki/Video_tracking',
  },
  reprodutibilidade: {
    description: 'Possibilidade de obter resultados consistentes ao repetir uma investigação sob condições descritas.',
    url: 'https://pt.wikipedia.org/wiki/Reprodutibilidade',
  },
  latência: {
    description: 'Intervalo entre um evento e a resposta observada.',
    url: 'https://pt.wikipedia.org/wiki/Lat%C3%AAncia',
  },
  calibração: {
    description: 'Ajuste ou comparação de um instrumento com uma referência conhecida.',
    url: 'https://pt.wikipedia.org/wiki/Calibra%C3%A7%C3%A3o',
  },
  segmentação: {
    description: 'Separação de uma imagem em regiões ou objetos de interesse.',
    url: 'https://pt.wikipedia.org/wiki/Segmenta%C3%A7%C3%A3o_de_imagem',
  },
  interpolação: {
    description: 'Estimativa de valores entre pontos conhecidos.',
    url: 'https://pt.wikipedia.org/wiki/Interpola%C3%A7%C3%A3o',
  },
};

function GlossaryText({ text, lang }: { text: string; lang: Lang }) {
  if (lang === 'en') return <>{text}</>;
  const pattern = /(oclusão|rastreamento|reprodutibilidade|latência|calibração|segmentação|interpolação)/gi;
  return (
    <>
      {text.split(pattern).map((part, i) => {
        const entry = glossary[part.toLocaleLowerCase('pt-BR')];
        return entry ? (
          <span className="article-explainer" key={i}>
            <button type="button" className="article-term">
              {part}
            </button>
            <span className="article-explainer-card">
              {entry.description}{' '}
              <a
                href={entry.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Saiba mais sobre ${part} na Wikipédia (nova aba)`}
              >
                Wikipédia ↗
              </a>
            </span>
          </span>
        ) : (
          part
        );
      })}
    </>
  );
}

function Figure({
  src,
  description,
  left,
  number,
  lang,
}: {
  src: string;
  description: string;
  left: boolean;
  number: string | undefined;
  lang: Lang;
}) {
  return (
    <div
      id={number ? `figura-${number}` : undefined}
      className={`article-figure-wrap${left ? ' article-figure-wrap--left' : ''}`}
    >
      <div className="article-figure-image">
        <img className="article-figure" src={src} alt={description} loading="lazy" />
      </div>
      <div className="article-figure-hover" aria-hidden="true">
        {description}
      </div>
      <details className="article-figure-info">
        <summary>{t(lang, 'Entenda esta figura', 'Understand this figure')}</summary>
        <p>{description}</p>
      </details>
    </div>
  );
}

const URL_AT_END = /^(https?:\/\/.*?)([.,;:)\]]*)$/;

/** Convert **bold**, *italic*, and http(s) addresses to links; do not render raw HTML. */
function inline(text: string, refs: Map<number, string>, ctx: ArticleRenderContext): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*|\*[^*]+\*|https?:\/\/\S+|\[\d+(?:\s*[,–-]\s*\d+)*\]|\b(?:[Ff]igura|[Ff]igure)\s+\d+\b)/g)
    .map((s, i) => {
      const figure = s.match(/^(?:[Ff]igura|[Ff]igure)\s+(\d+)$/);
      if (figure)
        return (
          <a
            key={i}
            href={`#figura-${figure[1]}`}
            onClick={(event) => {
              const target = document.getElementById(`figura-${figure[1]}`);
              if (!target) {
                event.preventDefault();
                return;
              }
              event.preventDefault();
              ctx.onJump(event.currentTarget);
              const section = target.closest('details');
              if (section) section.open = true;
              target.scrollIntoView({
                block: 'start',
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
              });
            }}
          >
            {s}
          </a>
        );
      if (/^\[\d/.test(s)) {
        const numbers = referenceNumbers(s.slice(1, -1));
        if (numbers.length && numbers.every((n) => refs.has(n))) {
          if (numbers.length === 1)
            return (
              <a
                key={i}
                href={`#referencia-${numbers[0]}`}
                onClick={(event) => goToReference(numbers[0], event.currentTarget, ctx.onJump)}
                title={refs.get(numbers[0])}
              >
                {s}
              </a>
            );
          return (
            <span className="article-citation" key={i}>
              <button
                type="button"
                aria-label={`${t(ctx.lang, 'Referências', 'References')} ${s}`}
                aria-haspopup="true"
              >
                {s}
              </button>
              <span className="article-citation-list">
                {numbers.map((n) => (
                  <a
                    key={n}
                    href={`#referencia-${n}`}
                    onClick={(event) =>
                      goToReference(
                        n,
                        event.currentTarget.closest('.article-citation')?.querySelector('button') ??
                          event.currentTarget,
                        ctx.onJump,
                      )
                    }
                  >
                    <strong>[{n}]</strong> {refs.get(n)} <span aria-hidden="true">→</span>
                  </a>
                ))}
              </span>
            </span>
          );
        }
      }
      if (s.startsWith('**') && s.endsWith('**') && s.length > 4) return <strong key={i}>{s.slice(2, -2)}</strong>;
      if (s.startsWith('*') && s.endsWith('*') && s.length > 2) return <em key={i}>{s.slice(1, -1)}</em>;
      const url = /^https?:\/\//.test(s) ? URL_AT_END.exec(s) : null;
      if (url) {
        return (
          <Fragment key={i}>
            <a
              href={url[1]}
              target="_blank"
              rel="noopener noreferrer"
              title={url[1]}
              aria-label={`${t(ctx.lang, 'Abrir', 'Open')} ${shortUrl(url[1])} ${t(ctx.lang, '(nova aba)', '(new tab)')}`}
            >
              {shortUrl(url[1])} ↗
            </a>
            {url[2]}
          </Fragment>
        );
      }
      return (
        <Fragment key={i}>
          <GlossaryText text={s} lang={ctx.lang} />
        </Fragment>
      );
    });
}

const isRow = (l: string) => l.trimStart().startsWith('|');
const cells = (l: string) =>
  l
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** Article Markdown subset: headings, paragraphs, lists, tables, and references; figures are handled separately. */
function render(md: string, refs: Map<number, string>, english: boolean, ctx: ArticleRenderContext): ReactNode[] {
  const out: ReactNode[] = [];
  const blocks = md.trim().split(/\n{2,}/);
  blocks.forEach((b, i) => {
    const lines = b
      .split('\n')
      .map((l) => l.replace(/\s+$/, ''))
      .filter(Boolean);
    if (lines.length === 0) return;
    if (b.startsWith('# ')) out.push(<h1 key={i}>{b.slice(2)}</h1>);
    else if (b.startsWith('## ')) out.push(<h2 key={i}>{b.slice(3)}</h2>);
    else if (b.startsWith('### ')) out.push(<h3 key={i}>{b.slice(4)}</h3>);
    else if (lines.every((l) => /^!\[[^\]]*\]\([^)]*\)$/.test(l))) {
      lines.forEach((line, j) => {
        const match = line.match(/^!\[([^\]]*)\]\(figures\/([^/)]+)\)$/);
        // Use the English figure with an English article and the localized source otherwise.
        const src =
          (match && (english ? figuresEn[`../../docs/research/figures/en/${match[2]}`] : undefined)) ||
          (match && figuresPt[`../data/articles-pt/figures/${match[2]}`]);
        if (src) {
          const description =
            blocks[i + 1]?.replace(/^\*\*(?:Figura|Figure) \d+\.\*\*\s*/, '').trim() ||
            t(ctx.lang, 'Figura ilustrativa do artigo.', 'Illustrative figure from the article.');
          out.push(
            <Figure
              key={`${i}-${j}`}
              number={blocks[i + 1]?.match(/^\*\*(?:Figura|Figure) (\d+)\./)?.[1]}
              src={src}
              description={description}
              left={(match?.[2]?.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0) ?? 0) % 2 === 0}
              lang={ctx.lang}
            />,
          );
        }
      });
    } else if (lines.every(isRow)) {
      const rows = lines.map(cells).filter((r) => !r.every((c) => /^:?-{3,}:?$/.test(c)));
      const [head, ...body] = rows;
      out.push(
        <section className="article-table" key={i} aria-label={t(ctx.lang, 'Tabela', 'Table')} tabIndex={0}>
          <table>
            <thead>
              <tr>
                {head.map((c, j) => (
                  <th key={j} scope="col">
                    {inline(c, refs, ctx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, j) => (
                <tr key={j}>
                  {r.map((c, k) => (
                    <td key={k}>{inline(c, refs, ctx)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>,
      );
    } else if (lines.every((l) => /^[-*] /.test(l))) {
      out.push(
        <ul key={i}>
          {lines.map((l, j) => (
            <li key={j}>{inline(l.slice(2), refs, ctx)}</li>
          ))}
        </ul>,
      );
    } else if (lines.every((l) => /^\d+\. /.test(l))) {
      out.push(
        <ol key={i}>
          {lines.map((l, j) => (
            <li key={j}>{inline(l.replace(/^\d+\. /, ''), refs, ctx)}</li>
          ))}
        </ol>,
      );
    } else if (lines.length > 1 && lines.every((l) => /^\[\d+\] /.test(l))) {
      out.push(
        <ul className="article-refs" key={i}>
          {lines.map((l, j) => (
            <li id={`referencia-${l.match(/^\[(\d+)\]/)?.[1]}`} key={j}>
              {l.match(/^\[\d+\]/)?.[0]} {inline(l.replace(/^\[\d+\] /, ''), refs, ctx)}
            </li>
          ))}
        </ul>,
      );
    } else if (i === 1 && lines.every((l) => l.startsWith('**') && l.includes(':**'))) {
      out.push(
        <p className="article-meta" key={i}>
          {lines.map((l, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {inline(l, refs, ctx)}
            </Fragment>
          ))}
        </p>,
      );
    } else {
      out.push(<p key={i}>{inline(lines.join(' '), refs, ctx)}</p>);
    }
  });
  return out;
}

function ArticleContent({
  markdown,
  english,
  lang,
  onJump,
}: {
  markdown: string;
  english: boolean;
  lang: Lang;
  onJump: (source: HTMLElement) => void;
}) {
  const ctx: ArticleRenderContext = { lang, onJump };
  const refs = new Map<number, string>();
  for (const line of markdown.split('\n')) {
    const match = line.match(/^\[(\d+)\] (.+)$/);
    if (match) refs.set(Number(match[1]), match[2].replace(/https?:\/\/\S+/g, '').trim());
  }
  const parts = markdown.split(/(?=^## )/m);
  const sections = parts.slice(1).map((part, index) => {
    const [heading, ...body] = part.split('\n');
    return { title: heading.slice(3).trim(), body: body.join('\n'), id: `topico-${index + 1}` };
  });
  return (
    <>
      {render(parts[0], refs, english, ctx)}
      {sections.length > 0 && (
        <nav className="article-contents" aria-label={t(lang, 'Conteúdo do artigo', 'Article contents')}>
          <h2>{t(lang, 'Conteúdo', 'Contents')}</h2>
          <ol>
            {sections.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  onClick={() => {
                    const target = document.getElementById(section.id) as HTMLDetailsElement | null;
                    if (target) target.open = true;
                  }}
                >
                  {section.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      )}
      {sections.map((section) => (
        <details className="article-section" id={section.id} key={section.id} open>
          <summary>
            <h2>{section.title}</h2>
          </summary>
          {render(section.body, refs, english, ctx)}
        </details>
      ))}
    </>
  );
}

function DownloadButton({ className, onClick, lang }: { className: string; onClick: () => void; lang: Lang }) {
  const label = t(lang, 'Baixar artigo em PDF', 'Download article as PDF');
  return (
    <button type="button" className={className} onClick={onClick} aria-label={label} title={label}>
      {t(lang, 'Baixar', 'Download')}
    </button>
  );
}

type ArticleSourceState =
  | { key: string; status: 'loading' | 'error' }
  | { key: string; status: 'loaded'; markdown: string };

export default function ArticlePage() {
  const { lang } = useLang();
  const { n = '' } = useParams();
  const id = n.padStart(2, '0');
  const idx = drafts.findIndex((p) => p.n === id);
  const englishLoader = englishArticles.get(id);
  const useEnglish = lang === 'en' && englishLoader !== undefined;
  const loader = useEnglish ? englishLoader : articles.get(id);
  const articleKey = `${id}-${useEnglish ? 'en' : 'pt'}`;

  if (idx === -1) return <Navigate to="/papers" replace />;

  return (
    <ArticleReader
      key={articleKey}
      articleKey={articleKey}
      id={id}
      idx={idx}
      lang={lang}
      useEnglish={useEnglish}
      englishLoader={englishLoader}
      loader={loader}
    />
  );
}

function ArticleReader({
  articleKey,
  id,
  idx,
  lang,
  useEnglish,
  englishLoader,
  loader,
}: {
  articleKey: string;
  id: string;
  idx: number;
  lang: Lang;
  useEnglish: boolean;
  englishLoader: (() => Promise<string>) | undefined;
  loader: (() => Promise<string>) | undefined;
}) {
  const { tr } = useLang();
  const [canReturn, setCanReturn] = useState(false);
  const returnToCitationRef = useRef<HTMLElement | null>(null);
  const [source, setSource] = useState<ArticleSourceState>();
  const [sourceAttempt, setSourceAttempt] = useState(0);
  const sourceKey = `${articleKey}-${sourceAttempt}`;

  useEffect(
    () => () => {
      returnToCitationRef.current = null;
    },
    [],
  );

  useEffect(() => {
    let current = true;
    if (!loader) {
      setSource({ key: sourceKey, status: 'error' });
      return () => {
        current = false;
      };
    }
    setSource({ key: sourceKey, status: 'loading' });
    void loader().then(
      (markdown) => {
        if (current) setSource({ key: sourceKey, status: 'loaded', markdown });
      },
      () => {
        if (current) setSource({ key: sourceKey, status: 'error' });
      },
    );
    return () => {
      current = false;
    };
  }, [loader, sourceKey]);

  const onJump = (citation: HTMLElement) => {
    returnToCitationRef.current = citation;
    setCanReturn(true);
  };
  const sourceIsCurrent = source?.key === sourceKey;
  const md = sourceIsCurrent && source?.status === 'loaded' ? source.markdown : undefined;
  const loading = !sourceIsCurrent || source?.status === 'loading';
  const loadFailed = sourceIsCurrent && source?.status === 'error';
  const prev = drafts[idx - 1];
  const next = drafts[idx + 1];
  const paper = drafts[idx];
  // Use the current UI language for the title and short label; both versions live in papers.ts.
  const copy = (p: Draft) => (lang === 'en' ? p.en : p);
  const title = useEnglish ? (md?.match(/^# (.+)$/m)?.[1] ?? copy(paper).title) : paper.title;

  return (
    <main className="article" id="page-content">
      <div className="article-top">
        <Link className="article-back" to="/papers">
          ← papers
        </Link>
        {md && (
          <DownloadButton
            className="article-download article-download--top"
            onClick={() => downloadArticle(id, title, md, useEnglish)}
            lang={lang}
          />
        )}
      </div>
      {lang === 'en' && !englishLoader && (
        <p className="article-language-note">
          The full English translation of this article is not available yet. Showing the Portuguese original.
        </p>
      )}
      {loading ? (
        <p role="status">{tr('Carregando artigo…', 'Loading article…')}</p>
      ) : loadFailed ? (
        <div role="alert">
          <p>{tr('Não foi possível carregar este artigo.', 'This article could not be loaded.')}</p>
          <button className="article-retry" type="button" onClick={() => setSourceAttempt((attempt) => attempt + 1)}>
            {tr('Tentar novamente', 'Try again')}
          </button>
        </div>
      ) : md ? (
        <article lang={useEnglish ? 'en' : 'pt-BR'}>
          <ArticleContent key={articleKey} markdown={md} english={useEnglish} lang={lang} onJump={onJump} />
        </article>
      ) : (
        <p role="alert">{tr('Não foi possível carregar este artigo.', 'This article could not be loaded.')}</p>
      )}
      {md && (
        <DownloadButton
          className="article-download"
          onClick={() => downloadArticle(id, title, md, useEnglish)}
          lang={lang}
        />
      )}
      {canReturn && (
        <button
          type="button"
          className="article-return"
          onClick={() => {
            const target = returnToCitationRef.current;
            returnToCitationRef.current = null;
            if (target?.isConnected) {
              const section = target.closest('details');
              if (section) section.open = true;
              target.scrollIntoView({
                block: 'center',
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
              });
              target.focus({ preventScroll: true });
            }
            setCanReturn(false);
          }}
        >
          {tr('← Voltar à leitura', '← Back to reading')}
        </button>
      )}
      <nav className="article-nav" aria-label={tr('Artigos', 'Articles')}>
        {prev ? (
          <Link to={`/papers/${prev.n}`}>
            ← {prev.n} {copy(prev).short}
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link to={`/papers/${next.n}`}>
            {next.n} {copy(next).short} →
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </main>
  );
}
