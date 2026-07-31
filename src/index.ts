/**
 * sorena エントリポイント。
 *
 * Webhook を 1 秒以内に 200 で返し、実処理は Cron Trigger（scheduled）で行う。
 * ルーティングのみ。ロジックは handlers/ 以下に置く。
 *
 * なぜ ctx.waitUntil() を使わないか（2026-07-31 本番実測）:
 *   waitUntil には実行時間の上限（実測 約30秒）があり、要件レビューは LLM の応答前に
 *   打ち切られた。打ち切りはログを残さず結果欄も空のままになるため、監査が黙って
 *   実行されない状態になる。KV にジョブを積んで scheduled で処理する構成に変更した。
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { handleScheduled } from "./handlers/scheduled.js";
import { verifyToken, KvIdempotencyStore } from "./lib/verify.js";
import { enqueue, pendingCount, type JobKind } from "./lib/queue.js";
import type { AutomationWebhook } from "./types/notion.js";

export interface Env {
  NOTION_TOKEN: string;
  WEBHOOK_TOKEN: string;
  ANTHROPIC_API_KEY: string;
  /** 冪等性（event_id）とジョブキューに使う KV。wrangler.toml で binding 済み */
  IDEMPOTENCY?: KVNamespace;
}

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) => c.text("ok"));

/** 滞留しているジョブ数の確認用（値は返さない・監視目的） */
app.get("/health/queue", async (c) => {
  if (!c.env.IDEMPOTENCY) return c.json({ ok: false, reason: "kv-unbound" }, 503);
  return c.json({ ok: true, pending: await pendingCount(c.env.IDEMPOTENCY) });
});

/**
 * Webhook 共通の受付。token 検証 → event_id 冪等チェック → ジョブを積んで即 200 を返す。
 * ここでは監査を実行しない。1 秒以内の応答に徹する。
 */
async function accept(c: Context<{ Bindings: Env }>, kind: JobKind): Promise<Response> {
  if (!verifyToken(c.req.query("token"), c.env.WEBHOOK_TOKEN)) {
    return c.text("unauthorized", 401);
  }

  // KV が無いとジョブを積めない＝監査が実行されない。黙って捨てず 503 で表面化させる
  if (!c.env.IDEMPOTENCY) {
    console.error("[accept] KV が未設定のためジョブを積めない", { kind });
    return c.text("queue unavailable", 503);
  }

  const body = (await c.req.json()) as AutomationWebhook;

  // 二重配信の保険（無限ループ防止の本体はステータス値の不一致）
  const eventId = body.source?.event_id;
  if (eventId) {
    const store = new KvIdempotencyStore(c.env.IDEMPOTENCY);
    if (await store.seen(eventId)) return c.text("duplicate", 200);
  }

  await enqueue(c.env.IDEMPOTENCY, kind, body);
  return c.text("accepted", 200);
}

app.post("/v1/webhooks/notion/consistency-check", (c) => accept(c, "consistency"));
app.post("/v1/webhooks/notion/requirement-review", (c) => accept(c, "review"));

export default {
  fetch: app.fetch,
  scheduled: (_event: ScheduledController, env: Env, ctx: ExecutionContext) =>
    ctx.waitUntil(handleScheduled(env)),
} satisfies ExportedHandler<Env>;
