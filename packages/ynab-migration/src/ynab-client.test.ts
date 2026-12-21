import { RateLimited, YnabApiError } from "@ynab-v2/ynab-api";
import { describe, expect, it, vi } from "vitest";
import { createYnabReader, readMigrationConfig } from "./ynab-client.ts";

/** Synthetic values only (constitution VII). */
const token = "migration-test-token-00000000000000000000000";
const plan = "0195c5a0-0000-7000-8000-000000000001";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const urlOf = (input: Parameters<typeof globalThis.fetch>[0]): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/** A YNAB that answers every read with an empty, valid body, recording each request. */
function recordingYnab() {
  const requests: { method: string; url: string }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
    const url = urlOf(input);
    requests.push({ method: init?.method ?? "GET", url });
    if (url.endsWith("/months")) {
      return Promise.resolve(json(200, { data: { months: [], server_knowledge: 7 } }));
    }
    if (url.endsWith("/settings")) {
      return Promise.resolve(json(200, { data: { settings: { currency_format: null } } }));
    }
    if (url.endsWith("/user")) {
      return Promise.resolve(json(200, { data: { user: { id: plan } } }));
    }
    if (url.includes("/money_movement_groups")) {
      return Promise.resolve(
        json(200, { data: { money_movement_groups: [], server_knowledge: 7 } }),
      );
    }
    if (url.includes("/transactions")) {
      return Promise.resolve(json(200, { data: { transactions: [], server_knowledge: 7 } }));
    }
    if (url.includes("/money_movements")) {
      return Promise.resolve(json(200, { data: { money_movements: [], server_knowledge: 7 } }));
    }
    return Promise.resolve(
      json(200, { data: { plan: { id: plan, name: "Home" }, server_knowledge: 7 } }),
    );
  });
  return { fetch, requests };
}

describe("YNAB reader (T040, FR-027)", () => {
  it("reads the whole plan first, then sends the stored knowledge for a delta", async () => {
    const { fetch, requests } = recordingYnab();
    const reader = createYnabReader({ token, fetch });
    expect(await reader.plan(plan)).toMatchObject({ serverKnowledge: 7, plan: { id: plan } });
    await reader.plan(plan, 42);
    expect(
      requests.map((r) => [
        new URL(r.url).pathname.endsWith("/transactions") ? "transactions" : "plan",
        new URL(r.url).searchParams.get("last_knowledge_of_server"),
      ]),
    ).toEqual([
      ["plan", null],
      ["transactions", null],
      ["plan", "42"],
      ["transactions", "42"],
    ]);
  });

  it("reads every transaction YNAB ever held, matched partners and deleted rows among them (R13)", async () => {
    // Observed 2026-12-21 on a real plan: only the list read since server knowledge 0 returns
    // the imports folded into a match and the deleted transactions; the whole read returns neither.
    const { fetch, requests } = recordingYnab();
    const reader = createYnabReader({ token, fetch });
    expect(await reader.everyTransaction(plan)).toEqual({ transactions: [], serverKnowledge: 7 });
    expect(
      requests.map((r) => new URL(r.url).searchParams.get("last_knowledge_of_server")),
    ).toEqual(["0"]);
    // Without a start date YNAB lists about the last year only: 324 of an archived real plan's
    // 5,594 rows, all since 2025-12; from 1900-01-01 it listed all of them (observed 2026-12-21).
    expect(requests.map((r) => new URL(r.url).searchParams.get("since_date"))).toEqual([
      "1900-01-01",
    ]);
  });

  it("links each split part to its other side from the transactions list, which the plan read leaves out", async () => {
    // Observed 2026-12-12: GET /plans/{id} sends subtransactions without transfer_transaction_id;
    // GET /plans/{id}/transactions sends it.
    const part = {
      id: "part-1",
      transaction_id: "split-1",
      transfer_account_id: "card",
      amount: -5,
    };
    const fetch = vi.fn<typeof globalThis.fetch>((input) =>
      Promise.resolve(
        urlOf(input).includes("/transactions")
          ? json(200, {
              data: {
                transactions: [
                  {
                    id: "split-1",
                    subtransactions: [{ ...part, transfer_transaction_id: "far-1" }],
                  },
                ],
                server_knowledge: 7,
              },
            })
          : json(200, {
              data: { plan: { id: plan, subtransactions: [part] }, server_knowledge: 7 },
            }),
      ),
    );
    const read = await createYnabReader({ token, fetch }).plan(plan);
    expect(read.plan.subtransactions).toMatchObject([
      { ...part, transfer_transaction_id: "far-1" },
    ]);
  });

  it("reads a delta's month whose categories YNAB sends as null as one with none changed", async () => {
    // Observed 2026-12-20 on a real plan: after YNAB recalculated Age of Money, a delta read
    // carried 8 months, 6 with `categories: null`, which the SDK's parser cannot map.
    const month = { month: "2026-11-01", age_of_money: 12, deleted: false, categories: null };
    const fetch = vi.fn<typeof globalThis.fetch>((input) =>
      Promise.resolve(
        urlOf(input).includes("/transactions")
          ? json(200, { data: { transactions: [], server_knowledge: 9 } })
          : json(200, { data: { plan: { id: plan, months: [month] }, server_knowledge: 9 } }),
      ),
    );
    const read = await createYnabReader({ token, fetch }).plan(plan, 7);
    expect(read.plan.months?.map((m) => [m.month, m.age_of_money, m.categories])).toEqual([
      ["2026-11-01", 12, []],
    ]);
  });

  it("refuses a live transfer part the transactions list does not link", async () => {
    const part = {
      id: "part-1",
      transaction_id: "split-1",
      transfer_account_id: "card",
      deleted: false,
    };
    const fetch = vi.fn<typeof globalThis.fetch>((input) =>
      Promise.resolve(
        urlOf(input).includes("/transactions")
          ? json(200, { data: { transactions: [], server_knowledge: 7 } })
          : json(200, {
              data: { plan: { id: plan, subtransactions: [part] }, server_knowledge: 7 },
            }),
      ),
    );
    const error = await createYnabReader({ token, fetch })
      .plan(plan)
      .catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/does not link the split part part-1/);
  });

  it("refuses a read during which YNAB changed, so plan and links come from one state", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>((input) =>
      Promise.resolve(
        urlOf(input).includes("/transactions")
          ? json(200, { data: { transactions: [], server_knowledge: 8 } })
          : json(200, { data: { plan: { id: plan }, server_knowledge: 7 } }),
      ),
    );
    const error = await createYnabReader({ token, fetch })
      .plan(plan)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(YnabApiError);
    expect((error as Error).message).toMatch(/changed while the plan was read/);
  });

  it("surfaces the retry time of a 429", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        json(429, { error: { id: "429", name: "too_many_requests" } }, { "retry-after": "120" }),
      ),
    );
    const error = await createYnabReader({ token, fetch })
      .plan(plan)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimited);
    expect((error as RateLimited).retryAfterSeconds).toBe(120);
  });

  // contracts/migration-cli.md: exit 2 when the YNAB API failed. A failure that brings no
  // YNAB error body escaped as an uncaught error (exit 1, a stack trace) before; seen twice on
  // 2026-12-12 on a first request after a pause.
  it("reports a network failure as a YNAB API failure", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.reject(new TypeError("fetch failed")),
    );
    const error = await createYnabReader({ token, fetch })
      .plan(plan)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(YnabApiError);
    expect((error as Error).message).toMatch(/could not reach YNAB/);
  });

  it("reports a server error without YNAB's error body as a YNAB API failure", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(new Response("<html>Bad Gateway</html>", { status: 502 })),
    );
    const error = await createYnabReader({ token, fetch })
      .plan(plan)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(YnabApiError);
    expect((error as Error).message).toMatch(/HTTP 502/);
  });

  it("reports any error page without YNAB's error body, and a cut-off body, as a YNAB API failure", async () => {
    for (const response of [
      () => new Response("<html>Forbidden</html>", { status: 403 }),
      () =>
        new Response('{"data": {"plan": ', {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ]) {
      const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(response()));
      const error = await createYnabReader({ token, fetch })
        .plan(plan)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(YnabApiError);
    }
  });

  it("issues only GET requests (FR-027)", async () => {
    const { fetch, requests } = recordingYnab();
    const reader = createYnabReader({ token, fetch });
    await reader.plan(plan);
    await reader.plan(plan, 1);
    await reader.moneyMovements(plan);
    await reader.moneyMovementGroups(plan);
    await reader.userId();
    await reader.months(plan);
    await reader.currencyFormat(plan);
    expect(requests).toHaveLength(9);
    expect(new Set(requests.map((r) => r.method))).toEqual(new Set(["GET"]));
  });

  it("never puts the token in an error, from YNAB or from the network (FR-027)", async () => {
    const refused = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(json(401, { error: { id: "401", name: "unauthorized", detail: "bad" } })),
    );
    const offline = vi.fn<typeof globalThis.fetch>(() =>
      Promise.reject(new TypeError("fetch failed")),
    );
    for (const fetch of [refused, offline]) {
      const error = await createYnabReader({ token, fetch })
        .plan(plan)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      const { cause } = error as Error;
      for (const seen of [error, cause]) {
        if (typeof seen === "object" && seen !== null) {
          expect(JSON.stringify(seen, Object.getOwnPropertyNames(seen))).not.toContain(token);
        }
      }
    }
  });

  it("reads the token from the environment and names it when missing, never its value", () => {
    expect(() => readMigrationConfig({})).toThrow(/YNAB_ACCESS_TOKEN/);
    expect(readMigrationConfig({ YNAB_ACCESS_TOKEN: token })).toEqual({ token });
  });
});
