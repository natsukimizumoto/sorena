/**
 * KV を使った簡易ジョブキュー。
 *
 * なぜ必要か（2026-07-31 本番実測）:
 *   Webhook 受信時に ctx.waitUntil() で監査を走らせる構成では、Cloudflare Workers の
 *   実行時間上限（実測 約30秒）で LLM の応答前に打ち切られた。打ち切りはログを残さず、
 *   結果欄は空のまま＝未監査で残る。安全側ではあるが監査が実行されない。
 *
 *   そこで Webhook は「ジョブを積んで 200 を返す」だけにし、実処理は Cron Trigger の
 *   scheduled ハンドラで行う。scheduled は waitUntil の制約下ではないため、より長い
 *   処理が可能になる（上限値は実測で確認する）。
 *
 * 制約（KV の性質上の割り切り）:
 *   - KV は結果整合。list が直近の put を返さないことがあり、最大1サイクル遅れる
 *   - 原子的な claim ができないため「取得したら即削除してから処理」する。処理中に
 *     Worker が落ちるとジョブは失われるが、その場合 Notion 側はトリガー状態のまま残る
 *     ので人が再度発火できる（未監査を問題なしにしない設計と整合）
 *   - cron の間隔（1分）より処理が長いと、実行が重なって同じジョブを二重処理し得る。
 *     書き込む内容は同じなので実害は小さいが、ゼロではない
 */
import type { AutomationWebhook } from "../types/notion.js";

/** どちらの監査か */
export type JobKind = "consistency" | "review";

export interface Job {
  kind: JobKind;
  /** Webhook のペイロードそのもの */
  body: AutomationWebhook;
  /** 実行に失敗した回数。上限に達したら破棄する */
  attempts: number;
  /** 積んだ時刻（epoch ms）。滞留時間の計測に使う */
  enqueuedAt: number;
}

/** ジョブキーの接頭辞。冪等性の evt: キーと同じ namespace を使うため分けている */
const PREFIX = "job:";
/** 失敗して積み直す上限。超えたら破棄し、Notion 側はトリガー状態のまま残す */
export const MAX_ATTEMPTS = 3;
/** ジョブの寿命。処理されないまま残り続けないように期限を切る */
const TTL_SECONDS = 3600;

/**
 * キー名。時刻を先頭に置くことで list の辞書順がおおよそ投入順になる。
 * 同一ミリ秒の衝突を避けるため event_id（無ければ乱数）を後ろに付ける。
 */
function keyFor(job: Job): string {
  const id = job.body.source?.event_id ?? crypto.randomUUID();
  return `${PREFIX}${String(job.enqueuedAt).padStart(15, "0")}:${id}`;
}

/** ジョブを積む。Webhook ハンドラから呼ぶ（1秒以内に返す必要があるので put 1回だけ） */
export async function enqueue(
  kv: KVNamespace,
  kind: JobKind,
  body: AutomationWebhook,
  attempts = 0
): Promise<string> {
  const job: Job = { kind, body, attempts, enqueuedAt: Date.now() };
  const key = keyFor(job);
  await kv.put(key, JSON.stringify(job), { expirationTtl: TTL_SECONDS });
  return key;
}

/**
 * 未処理ジョブを最大 limit 件取り出す。取り出したキーは即削除する（二重処理を減らすため）。
 * 壊れた値は削除だけして読み飛ばす（キューを詰まらせない）。
 */
export async function claim(kv: KVNamespace, limit: number): Promise<Job[]> {
  const listed = await kv.list({ prefix: PREFIX, limit });
  const jobs: Job[] = [];

  for (const { name } of listed.keys) {
    const raw = await kv.get(name);
    await kv.delete(name); // 取得したら先に消す。処理中に別の tick が拾わないように
    if (!raw) continue;
    try {
      jobs.push(JSON.parse(raw) as Job);
    } catch {
      console.error("[queue] ジョブの解釈に失敗したため破棄", { key: name });
    }
  }
  return jobs;
}

/**
 * 失敗したジョブを積み直す。上限に達していたら破棄して false を返す。
 * 破棄しても Notion 側はトリガー状態のまま残るので、人が再度発火できる。
 */
export async function requeue(kv: KVNamespace, job: Job): Promise<boolean> {
  if (job.attempts + 1 >= MAX_ATTEMPTS) return false;
  await enqueue(kv, job.kind, job.body, job.attempts + 1);
  return true;
}

/** 未処理ジョブの件数（監視用。KV の list は上限があるので概算） */
export async function pendingCount(kv: KVNamespace): Promise<number> {
  const listed = await kv.list({ prefix: PREFIX, limit: 1000 });
  return listed.keys.length;
}
