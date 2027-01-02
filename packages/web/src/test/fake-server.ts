/**
 * A stand-in for the local server in component tests: routes are matched on
 * "METHOD /path" and every request is recorded, so tests can check what was sent.
 */
export type Handler = (body: unknown, url: URL) => { status?: number; body?: unknown } | unknown;

export class FakeServer {
  readonly calls: { method: string; path: string; body: unknown }[] = [];
  private readonly routes = new Map<string, Handler>();

  on(route: string, handler: Handler): this {
    this.routes.set(route, handler);
    return this;
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://localhost');
    const method = init?.method ?? 'GET';
    const raw = init?.body;
    const body = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
    // Routes are written unencoded, the way a person reads them.
    const path = decodeURIComponent(url.pathname);
    this.calls.push({ method, path, body });
    const handler = this.routes.get(`${method} ${path}`);
    if (!handler)
      return json(404, { error: 'not_found', message: `No fake for ${method} ${path}` });
    const out = await handler(body, url);
    if (out && typeof out === 'object' && 'status' in out && typeof out.status === 'number') {
      return json(out.status, (out as { body?: unknown }).body ?? {});
    }
    return json(200, out);
  };

  paths(method?: string): string[] {
    return this.calls
      .filter((c) => !method || c.method === method)
      .map((c) => `${c.method} ${c.path}`);
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
