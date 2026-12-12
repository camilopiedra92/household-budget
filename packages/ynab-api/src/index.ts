import { Configuration, type Middleware } from "ynab";

/**
 * What the Lab (the only writer) and the migration (read-only) share to talk to the YNAB API:
 * errors that never carry the request, so never the token, and the 429 handling.
 */

export class RateLimited extends Error {
  override readonly name = "RateLimited";
  readonly retryAfterSeconds: number | null;
  constructor(retryAfterSeconds: number | null) {
    super(
      `YNAB rate limit reached (200 requests per hour)${retryAfterSeconds === null ? "" : `; retry after ${String(retryAfterSeconds)} s`}`,
    );
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** A YNAB API error, carrying only what YNAB said: never the request, so never the token. */
export class YnabApiError extends Error {
  override readonly name = "YnabApiError";
  /** YNAB's error id, e.g. "404.2". */
  readonly id: string;
  constructor(id: string, message: string) {
    super(message);
    this.id = id;
  }
}

const rateLimit: Middleware = {
  post: (context) => {
    if (context.response.status === 429) {
      const header = context.response.headers.get("retry-after");
      const seconds = header === null ? Number.NaN : Number(header);
      throw new RateLimited(Number.isFinite(seconds) ? seconds : null);
    }
    return Promise.resolve(context.response);
  },
};

/** Runs one SDK call, turning YNAB's error body into a YnabApiError. */
export async function call<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    // The SDK throws YNAB's error body on a non-2xx response; keep only its id, name and
    // detail. Anything else (a network failure, a bug) propagates unchanged.
    const body =
      typeof error === "object" && error !== null && "error" in error
        ? (error as { error: { id?: string; name?: string; detail?: string } }).error
        : undefined;
    if (body === undefined) throw error;
    throw new YnabApiError(
      body.id ?? "?",
      `YNAB ${body.id ?? "?"} ${body.name ?? ""}: ${body.detail ?? ""}`.trim(),
    );
  }
}

export interface ConnectionOptions {
  readonly token: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly basePath?: string;
  /** Runs before the rate-limit check, e.g. to count or to refuse a request. */
  readonly middleware?: readonly Middleware[];
}

/** The SDK configuration both callers use: their middleware, then the 429 handling. */
export function ynabConfiguration(options: ConnectionOptions): Configuration {
  return new Configuration({
    accessToken: options.token,
    ...(options.basePath === undefined ? {} : { basePath: options.basePath }),
    ...(options.fetch === undefined ? {} : { fetchApi: options.fetch }),
    middleware: [...(options.middleware ?? []), rateLimit],
  });
}
