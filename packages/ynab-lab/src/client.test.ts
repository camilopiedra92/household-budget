import { describe, expect, it, vi } from "vitest";
import { createLabClient, LabGuardError, RateLimited, readLabConfig } from "./client.ts";

const token = "lab-test-token-0000000000000000000000000000";
const lab = "268b2e08-0000-4000-8000-000000000001";
const other = "0195c5b2-0000-4000-8000-000000000002";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

describe("lab client (research R13, T017a)", () => {
  it("refuses any plan other than the configured lab before sending a request", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createLabClient({ token, labPlanId: lab, fetch });
    await expect(client.deleteTransaction(other, "x")).rejects.toThrow(LabGuardError);
    await expect(client.setAssigned(other, "2026-12-01", "c", 1000)).rejects.toThrow(LabGuardError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never puts the token in an error", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(json(401, { error: { id: "401", name: "unauthorized", detail: "bad" } })),
    );
    const client = createLabClient({ token, labPlanId: lab, fetch });
    const error = await client.listTransactionIds(lab).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(token);
  });

  it("surfaces the retry time of a 429", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        json(429, { error: { id: "429", name: "too_many_requests" } }, { "retry-after": "120" }),
      ),
    );
    const client = createLabClient({ token, labPlanId: lab, fetch });
    const error = await client.listTransactionIds(lab).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimited);
    expect((error as RateLimited).retryAfterSeconds).toBe(120);
  });

  it("reads its configuration from the environment and names what is missing, never the token", () => {
    expect(() => readLabConfig({})).toThrow(/YNAB_ACCESS_TOKEN/);
    expect(() => readLabConfig({ YNAB_ACCESS_TOKEN: token })).toThrow(/YNAB_LAB_PLAN_ID/);
    expect(readLabConfig({ YNAB_ACCESS_TOKEN: token, YNAB_LAB_PLAN_ID: lab })).toMatchObject({
      labPlanId: lab,
    });
  });

  it("creates a transfer through the destination account's transfer payee", async () => {
    const bodies: unknown[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/accounts")) {
        return Promise.resolve(
          json(200, {
            data: {
              server_knowledge: 1,
              accounts: [
                {
                  id: "acc-card",
                  name: "Card",
                  type: "creditCard",
                  on_budget: true,
                  closed: false,
                  balance: 0,
                  cleared_balance: 0,
                  uncleared_balance: 0,
                  transfer_payee_id: "payee-to-card",
                  deleted: false,
                },
              ],
            },
          }),
        );
      }
      bodies.push(JSON.parse(typeof init?.body === "string" ? init.body : "null"));
      return Promise.resolve(
        json(201, {
          data: {
            transaction_ids: ["t1"],
            server_knowledge: 2,
            transaction: {
              id: "t1",
              date: "2026-12-12",
              amount: -150000,
              cleared: "uncleared",
              approved: true,
              account_id: "acc-checking",
              account_name: "Checking",
              deleted: false,
              subtransactions: [],
            },
          },
        }),
      );
    });
    const client = createLabClient({ token, labPlanId: lab, fetch });
    await client.createTransaction(lab, {
      accountId: "acc-checking",
      date: "2026-12-12",
      amount: -150_000,
      transferAccountId: "acc-card",
    });
    expect(bodies[0]).toMatchObject({
      transaction: { payee_id: "payee-to-card", category_id: null },
    });
  });

  it("treats deleting a transaction that is already gone as done (a transfer's pair goes with it)", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        json(404, {
          error: { id: "404.2", name: "resource_not_found", detail: "Resource not found" },
        }),
      ),
    );
    const client = createLabClient({ token, labPlanId: lab, fetch });
    await expect(client.deleteTransaction(lab, "gone")).resolves.toBeUndefined();
  });

  it("counts every request it sends, since YNAB does not report the remaining budget", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(json(200, { data: { server_knowledge: 1, transactions: [] } })),
    );
    const client = createLabClient({ token, labPlanId: lab, fetch });
    await client.listTransactionIds(lab);
    await client.listTransactionIds(lab);
    expect(client.requestCount()).toBe(2);
  });
});
