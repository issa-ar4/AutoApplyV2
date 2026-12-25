/**
 * Core has no DOM or Node types, so that nothing in it can do I/O. `URL` is a
 * pure parser that every runtime the app uses has, so the part of it core needs
 * is declared here.
 */
declare class URLSearchParams {
  get(name: string): string | null;
  entries(): IterableIterator<[string, string]>;
}

declare class URL {
  constructor(input: string, base?: string);
  readonly protocol: string;
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
}
