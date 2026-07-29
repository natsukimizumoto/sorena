/**
 * sorena エントリポイント。
 * Webhook を 1 秒以内に 200 で返し、実処理は ctx.waitUntil で非同期実行する。
 * ルーティングのみ。ロジックは handlers/ 以下に置く。
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { handleConsistencyCheck } from "./handlers/consistency-check.js";
import { handleRequirementReview } from "./handlers/requirement-review.js";
import { verifyToken, KvIdempotencyStore } from "./lib/verify.js";
import type { AutomationWebhook } from "./types/notion.js";

export interface Env {
  NOTION_TOKEN: string;
  WEBHOOK_TOKEN: string;
  ANTHROPIC_API_KEY: string;
  /** 冪等性用の KV（任意。未設定なら重複排除はスキップ）。wrangler.toml で binding を追加する */
  IDEMPOTENCY?: KVNamespace;
}

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) => c.text("ok"));

/**
 * Webhook 共通の受付。token 検証 → event_id 冪等チェック → 非同期で監査を起動し、即 200 を返す。
 * 実処理はハンドラ側で完結し、ここでは 1 秒以内の応答に徹する。
 */
async function accept(
  c: Context<{ Bindings: Env }>,
  run: (body: AutomationWebhook, env: Env) => Promise<void>
): Promise<Response> {
  if (!verifyToken(c.req.query("token"), c.env.WEBHOOK_TOKEN)) {
    return c.text("unauthorized", 401);
  }
  const body = (await c.req.json()) as AutomationWebhook;

  // 二重配信の保険（無限ループ防止の本体はステータス値の不一致）
  const eventId = body.source?.event_id;
  if (c.env.IDEMPOTENCY && eventId) {
    const store = new KvIdempotencyStore(c.env.IDEMPOTENCY);
    if (await store.seen(eventId)) return c.text("duplicate", 200);
  }

  c.executionCtx.waitUntil(run(body, c.env));
  return c.text("accepted", 200);
}

app.post("/v1/webhooks/notion/consistency-check", (c) => accept(c, handleConsistencyCheck));
app.post("/v1/webhooks/notion/requirement-review", (c) => accept(c, handleRequirementReview));

export default app;
