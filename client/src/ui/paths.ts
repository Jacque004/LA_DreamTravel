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

/**
 * Lien interne.
 * En local : « /login ».
 * Sur GitHub Pages : « /LA_DreamTravel/login/ », avec le slash final pour servir index.html.
 */
export function appPath(pathWithQuery = '/'): string {
  const { suffix, query } = splitPath(pathWithQuery);
  const base = siteBase();
  const path = !base || suffix === '/' ? suffix : `${suffix.replace(/\/$/, '')}/`;
  return `${base}${path}${query}`;
}

export function goTo(pathWithQuery: string): void {
  const target = appPath(pathWithQuery);
  const here = `${window.location.pathname}${window.location.search}`;
  if (here !== target) {
    window.location.replace(target);
  }
}

/** Chemin de la page, sans le préfixe du site ni le slash final. */
export function currentPagePath(): string {
  return pathnameWithoutBase().replace(/\/$/, '') || '/';
}

/** Paramètres « ?reference= » et « ?reprise= ». */
export function pageSearchParams(): URLSearchParams {
  return new URLSearchParams(window.location.search);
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
