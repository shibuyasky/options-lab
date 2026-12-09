export function apiPath(req: {url?:string; query?:Record<string,string|string[]>}) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== '/api/dispatch') {
    const original = /^\/api\/([a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)+)$/.exec(url.pathname);
    return original?.[1] ?? null;
  }
  const area = req.query?.routeArea ?? url.searchParams.get('routeArea');
  const action = req.query?.routeAction ?? url.searchParams.get('routeAction');
  if (url.searchParams.getAll('routeArea').length > 1 || url.searchParams.getAll('routeAction').length > 1
    || typeof area !== 'string' || typeof action !== 'string'
    || !/^[a-z][a-z0-9-]*$/.test(area) || !/^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*$/.test(action)) return null;
  return area + '/' + action;
}
