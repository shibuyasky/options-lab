interface RoutingRequest {url?:string; query?:Record<string,string|string[]>}

export function apiRoute(req:RoutingRequest) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const query = new URLSearchParams(url.search);
  const rewritten = url.pathname === '/api/dispatch';
  for (const [key,value] of Object.entries(req.query ?? {})) {
    if (rewritten && (key === 'routeArea' || key === 'routeAction')) continue;
    if (!query.has(key)) for (const item of Array.isArray(value) ? value : [value]) query.append(key,item);
  }
  if (!rewritten) {
    const path = /^\/api\/([a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*)$/.exec(url.pathname)?.[1];
    return path ? {path,query} : null;
  }
  const routeValue = (key:string) => {
    const values = url.searchParams.getAll(key);
    const forwarded = req.query?.[key];
    if (values.length > 1 || Array.isArray(forwarded)
      || (values.length && forwarded !== undefined && forwarded !== values[0])) return null;
    return forwarded ?? values[0];
  };
  const area = routeValue('routeArea');
  const action = routeValue('routeAction');
  if (!area || !/^[a-z][a-z0-9-]*$/.test(area)
    || action === null || (action !== undefined && !/^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/.test(action))) return null;
  query.delete('routeArea');
  query.delete('routeAction');
  return {path:action ? area + '/' + action : area,query};
}

export function apiPath(req:RoutingRequest) { return apiRoute(req)?.path ?? null; }
