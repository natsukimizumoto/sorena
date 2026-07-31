/**
 * Cron Trigger から呼ばれるジョブ処理。
 *
 * Webhook は KV にジョブを積むだけで即 200 を返し、実処理をここで行う。
 * ctx.waitUntil() の実行時間上限（実測 約30秒）を回避するための構成。
 *
 * 方針:
 *   - 1 件ずつ順に処理する。並列にすると 1 件あたりの所要が伸びて全体が読めなくなる
 *   - 時間予算を超えたら、残りは次の tick に回す（上限値が未知でも自衛できる）
 *   - 1 件の失敗で残りを止めない。失敗したジョブは積み直す（上限回数まで）
 *   - 所要時間をログに出す。scheduled ハンドラの実際の上限を実測するための計測
 */
import type { Env } from "../index.js";
import { claim, requeue, type Job } from "../lib/queue.js";
import { handleConsistencyCheck } from "./consistency-check.js";
import { handleRequirementReview } from "./requirement-review.js";

/** 1 tick で取り出す上限。cron は毎分なので、詰まっても次で消化できる */
const MAX_JOBS_PER_TICK = 5;
/**
 * 新しいジョブに着手してよい残り時間の目安。
 * scheduled ハンドラの上限は未確認のため、まずは保守的に置いて実測する。
 * 経過がこれを超えたら着手せず次の tick に回す。
 */
const TIME_BUDGET_MS = 60_000;

function runJob(job: Job, env: Env): Promise<void> {
  return job.kind === "consistency"
    ? handleConsistencyCheck(job.body, env)
    : handleRequirementReview(job.body, env);
}

export async function handleScheduled(env: Env): Promise<void> {
  const t0 = Date.now();

  if (!env.IDEMPOTENCY) {
    console.error("[scheduled] KV が未設定のためジョブを処理できない");
    return;
  }

  const jobs = await claim(env.IDEMPOTENCY, MAX_JOBS_PER_TICK);
  if (jobs.length === 0) return;

  console.log("[scheduled] 開始", { claimed: jobs.length });

  let done = 0;
  let failed = 0;
  let deferred = 0;

  for (const job of jobs) {
    const elapsed = Date.now() - t0;
    if (elapsed > TIME_BUDGET_MS) {
      // 予算超過。着手せず積み直して次の tick に回す（attempts は増やさない）
      await requeue(env.IDEMPOTENCY, { ...job, attempts: job.attempts - 1 });
      deferred++;
      continue;
    }

    const jobStartedAt = Date.now();
    try {
      await runJob(job, env);
      done++;
      console.log("[scheduled] ジョブ完了", {
        kind: job.kind,
        pageId: job.body.data?.id,
        ms: Date.now() - jobStartedAt,
        waitedMs: jobStartedAt - job.enqueuedAt,
        attempts: job.attempts,
      });
    } catch (err) {
      // ハンドラ内部の失敗は各ハンドラが握って握りつぶす設計なので、ここに来るのは
      // ハンドラ自体が投げた想定外の例外のみ
      failed++;
      const requeued = await requeue(env.IDEMPOTENCY, job);
      console.error("[scheduled] ジョブ失敗", {
        kind: job.kind,
        pageId: job.body.data?.id,
        ms: Date.now() - jobStartedAt,
        attempts: job.attempts,
        requeued,
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  }

  console.log("[scheduled] 終了", {
    totalMs: Date.now() - t0,
    done,
    failed,
    deferred,
  });
}
