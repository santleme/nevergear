import { Link } from 'react-router-dom';
import { useLang } from '../i18n';

export default function NotFoundPage() {
  const { tr } = useLang();

  return (
    <main className="not-found" id="page-content">
      <p className="not-found-code">{tr('404 / NÃO ENCONTRADO', '404 / NOT FOUND')}</p>
      <h1>{tr('Página não encontrada', 'Page not found')}</h1>
      <p className="not-found-copy">
        {tr(
          'Este endereço não corresponde a uma página do Nevergear.',
          'This address does not match a Nevergear page.',
        )}
      </p>
      <Link className="not-found-home" to="/">
        {tr('← Voltar ao início', '← Back to home')}
      </Link>
    </main>
  );
}
