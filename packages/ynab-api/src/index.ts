import { Configuration, FetchError, type Middleware } from "ynab";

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
    const { status, headers } = context.response;
    if (status === 429) {
      const header = headers.get("retry-after");
      const seconds = header === null ? Number.NaN : Number(header);
      throw new RateLimited(Number.isFinite(seconds) ? seconds : null);
    }
    // An error page that is not YNAB's (a gateway's, a proxy's) carries no YNAB error body;
    // the SDK would fail parsing it as JSON, indistinguishable from a bug.
    if (status >= 400 && !(headers.get("content-type") ?? "").includes("json")) {
      throw new YnabApiError(String(status), `YNAB answered HTTP ${String(status)}`);
    }
    return Promise.resolve(context.response);
  },
};

/** Runs one SDK call, turning YNAB's error body into a YnabApiError. */
export async function call<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    // A network failure reaches no YNAB at all. Its cause names the failure (a reset, a DNS
    // error); the request, and so the token, is never in it.
    if (error instanceof FetchError) {
      const cause: unknown = error.cause;
      const detail =
        cause instanceof Error
          ? cause.cause instanceof Error
            ? cause.cause.message
            : cause.message
          : "";
      throw new YnabApiError(
        "network",
        `could not reach YNAB${detail === "" ? "" : `: ${detail}`}`,
      );
    }
    // Inside an SDK call the only JSON parsed is YNAB's response, so a SyntaxError is a body
    // cut off or not JSON at all.
    if (error instanceof SyntaxError)
      throw new YnabApiError("response", "YNAB sent a response that is not valid JSON");
    // The SDK throws YNAB's error body on a non-2xx response; keep only its id, name and
    // detail. Anything else (a bug) propagates unchanged.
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
