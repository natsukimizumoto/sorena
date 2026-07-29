import { describe, it, expect } from "vitest";
import app from "../src/index.js";

/** 最小の KV フェイク */
function fakeKv() {
  const map = new Map<string, string>();
  return {
    async get(k: string) {
      return map.get(k) ?? null;
    },
    async put(k: string, v: string) {
      map.set(k, v);
    },
  };
}

/** waitUntil を握りつぶす ExecutionContext スタブ（バックグラウンド処理は検証対象外） */
const ctx = { waitUntil: (_p: Promise<unknown>) => {}, passThroughOnException: () => {} } as any;

const WH = "tok"; // テスト用の webhook トークン（本物ではない）

function makeEnv() {
  return {
    NOTION_TOKEN: "n",
    WEBHOOK_TOKEN: WH,
    ANTHROPIC_API_KEY: "a",
    IDEMPOTENCY: fakeKv(),
  };
}

// プロジェクト未紐付け（properties 空）→ 整合性ハンドラは早期 return（ネットワーク呼び出しなし）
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
});
