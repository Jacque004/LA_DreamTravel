/** Préfixe public : vide en local, « /LA_DreamTravel » sur GitHub Pages. */
function siteBase(): string {
  return import.meta.env.BASE_URL.replace(/\/$/, '');
}

function splitPath(pathWithQuery: string): { suffix: string; query: string } {
  const queryAt = pathWithQuery.indexOf('?');
  const rawPath = queryAt === -1 ? pathWithQuery : pathWithQuery.slice(0, queryAt);
  const query = queryAt === -1 ? '' : pathWithQuery.slice(queryAt);
  const suffix = rawPath === '' || rawPath === '/' ? '/' : rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  return { suffix, query };
}

/** Lien interne. Sur GitHub Pages, la section reste dans le fragment pour éviter un 404. */
export function appPath(pathWithQuery = '/'): string {
  const { suffix, query } = splitPath(pathWithQuery);
  const base = siteBase();
  if (base) {
    return `${base}/#${suffix}${query}`;
  }
  return `${suffix}${query}`;
}

/** Chemin de la page, sans le préfixe du site ni le slash final. */
export function currentPagePath(): string {
  const hashed = hashPath();
  const path = hashed ?? pathnameWithoutBase();
  return path.replace(/\/$/, '') || '/';
}

/** Paramètres de la page, lus dans le fragment sur GitHub Pages. */
export function pageSearchParams(): URLSearchParams {
  const hash = window.location.hash;
  if (hash.startsWith('#/')) {
    const queryAt = hash.indexOf('?');
    return new URLSearchParams(queryAt === -1 ? '' : hash.slice(queryAt + 1));
  }
  return new URLSearchParams(window.location.search);
}

function hashPath(): string | null {
  const hash = window.location.hash;
  if (!hash.startsWith('#/')) {
    return null;
  }
  const queryAt = hash.indexOf('?');
  return queryAt === -1 ? hash.slice(1) : hash.slice(1, queryAt);
}

function pathnameWithoutBase(): string {
  const base = siteBase();
  let path = window.location.pathname;
  if (base && (path === base || path.startsWith(`${base}/`))) {
    path = path.slice(base.length) || '/';
  }
  if (!path.startsWith('/')) {
    path = `/${path}`;
  }
  return path;
}
