/** Préfixe public : « / » en local, « /LA_DreamTravel/ » sur GitHub Pages. */
function siteBase(): string {
  return import.meta.env.BASE_URL.replace(/\/$/, '');
}

/** Construit une URL interne, en conservant la requête éventuelle. */
export function appPath(pathWithQuery = '/'): string {
  const queryAt = pathWithQuery.indexOf('?');
  const rawPath = queryAt === -1 ? pathWithQuery : pathWithQuery.slice(0, queryAt);
  const query = queryAt === -1 ? '' : pathWithQuery.slice(queryAt);
  const suffix = rawPath === '' || rawPath === '/' ? '/' : rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  return `${siteBase()}${suffix}${query}`;
}

/** Chemin de la page, sans le préfixe du site ni le slash final. */
export function currentPagePath(): string {
  const base = siteBase();
  let path = window.location.pathname;
  if (base && (path === base || path.startsWith(`${base}/`))) {
    path = path.slice(base.length) || '/';
  }
  if (!path.startsWith('/')) {
    path = `/${path}`;
  }
  return path.replace(/\/$/, '') || '/';
}
