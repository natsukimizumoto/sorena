/**
 * sorena エントリポイント。
 * Webhook を 1 秒以内に 200 で返し、実処理は ctx.waitUntil で非同期実行する。
 * ルーティングのみ。ロジックは handlers/ 以下に置く。
 */
import { Hono } from "hono";
import { handleConsistencyCheck } from "./handlers/consistency-check.js";
import { handleRequirementReview } from "./handlers/requirement-review.js";
import { verifyToken } from "./lib/verify.js";
import type { AutomationWebhook } from "./types/notion.js";

export interface Env {
  NOTION_TOKEN: string;
  WEBHOOK_TOKEN: string;
  ANTHROPIC_API_KEY: string;
}

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) => c.text("ok"));

app.post("/v1/webhooks/notion/consistency-check", async (c) => {
  if (!verifyToken(c.req.query("token"), c.env.WEBHOOK_TOKEN)) {
    return c.text("unauthorized", 401);
  }
  const body = (await c.req.json()) as AutomationWebhook;
  // 先に 200 を返し、監査は非同期で走らせる
  c.executionCtx.waitUntil(handleConsistencyCheck(body, c.env));
  return c.text("accepted", 200);
});

app.post("/v1/webhooks/notion/requirement-review", async (c) => {
  if (!verifyToken(c.req.query("token"), c.env.WEBHOOK_TOKEN)) {
    return c.text("unauthorized", 401);
  }
  const body = (await c.req.json()) as AutomationWebhook;
  c.executionCtx.waitUntil(handleRequirementReview(body, c.env));
  return c.text("accepted", 200);
});

export default app;
