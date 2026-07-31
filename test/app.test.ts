import { describe, it, expect } from "vitest";
import worker from "../src/index.js";
import { fakeKv } from "./helpers/fake-kv.js";

const app = { fetch: worker.fetch };

/** waitUntil を握りつぶす ExecutionContext スタブ */
const ctx = { waitUntil: (_p: Promise<unknown>) => {}, passThroughOnException: () => {} } as any;

const WH = "tok"; // テスト用の webhook トークン（本物ではない）

function makeEnv(withKv = true) {
  return {
    NOTION_TOKEN: "n",
    WEBHOOK_TOKEN: WH,
    ANTHROPIC_API_KEY: "a",
    ...(withKv ? { IDEMPOTENCY: fakeKv() } : {}),
  };
}

function body(eventId: string) {
  return JSON.stringify({
    source: { type: "automation", automation_id: "a", action_id: "ac", event_id: eventId, attempt: 1 },
    data: {
      object: "page",
      id: "page-1",
      parent: { type: "data_source_id", data_source_id: "ds", database_id: "db" },
      properties: {},
      url: "",
    },
  });
}

const URL_BASE = "http://x/v1/webhooks/notion/consistency-check";

describe("Webhook ルーティング", () => {
  it("health は ok を返す", async () => {
    const res = await app.fetch(new Request("http://x/health"), makeEnv() as any, ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("token 不一致は 401", async () => {
    const res = await app.fetch(
      new Request(`${URL_BASE}?token=wrong`, { method: "POST", body: body("e1") }),
      makeEnv() as any,
      ctx
    );
    expect(res.status).toBe(401);
  });

  it("正しい token なら 200 accepted", async () => {
    const res = await app.fetch(
      new Request(`${URL_BASE}?token=${WH}`, { method: "POST", body: body("e1") }),
      makeEnv() as any,
      ctx
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("accepted");
  });

  it("同じ event_id の二重配信は duplicate（同一 env で状態共有）", async () => {
    const env = makeEnv() as any;
    const first = await app.fetch(
      new Request(`${URL_BASE}?token=${WH}`, { method: "POST", body: body("dup") }),
      env,
      ctx
    );
    expect(await first.text()).toBe("accepted");
    const second = await app.fetch(
      new Request(`${URL_BASE}?token=${WH}`, { method: "POST", body: body("dup") }),
      env,
      ctx
    );
    expect(second.status).toBe(200);
    expect(await second.text()).toBe("duplicate");
  });

  it("受付時にジョブが KV に積まれる（実処理はここでは走らない）", async () => {
    const env = makeEnv() as any;
    await app.fetch(
      new Request(`${URL_BASE}?token=${WH}`, { method: "POST", body: body("q1") }),
      env,
      ctx
    );
    const listed = await env.IDEMPOTENCY.list({ prefix: "job:" });
    expect(listed.keys).toHaveLength(1);
    const job = JSON.parse(await env.IDEMPOTENCY.get(listed.keys[0]!.name));
    expect(job.kind).toBe("consistency");
    expect(job.attempts).toBe(0);
    expect(job.body.data.id).toBe("page-1");
  });

  it("要件レビューのパスは review として積まれる", async () => {
    const env = makeEnv() as any;
    await app.fetch(
      new Request(`http://x/v1/webhooks/notion/requirement-review?token=${WH}`, {
        method: "POST",
        body: body("q2"),
      }),
      env,
      ctx
    );
    const listed = await env.IDEMPOTENCY.list({ prefix: "job:" });
    const job = JSON.parse(await env.IDEMPOTENCY.get(listed.keys[0]!.name));
    expect(job.kind).toBe("review");
  });

  it("KV 未設定なら 503（黙って監査を捨てない）", async () => {
    const res = await app.fetch(
      new Request(`${URL_BASE}?token=${WH}`, { method: "POST", body: body("nokv") }),
      makeEnv(false) as any,
      ctx
    );
    expect(res.status).toBe(503);
  });

  it("/health/queue は滞留件数を返す", async () => {
    const env = makeEnv() as any;
    await app.fetch(
      new Request(`${URL_BASE}?token=${WH}`, { method: "POST", body: body("hq") }),
      env,
      ctx
    );
    const res = await app.fetch(new Request("http://x/health/queue"), env, ctx);
    expect(await res.json()).toEqual({ ok: true, pending: 1 });
  });
});
