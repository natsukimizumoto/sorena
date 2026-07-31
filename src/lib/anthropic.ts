/**
 * LLM（Anthropic）呼び出し。ハンドラから直接呼ばず、必ずこの層を通す（CLAUDE.md 4）。
 *
 * 方針:
 *   - 監査は厳密な JSON 出力を要求する。LLM 応答からJSONを取り出し、パースする
 *   - JSON パース失敗時は最大 (attempts-1) 回リトライ（要件定義v2 D-2）
 *   - リトライ上限に達したら AuditFailure を投げる。呼び出し側はこれを捕捉し、
 *     結果を書かず「問題なし」にもしない（未監査と問題なしを区別する）
 *   - API キーは env 経由。ログ・エラーレスポンスに出さない（CLAUDE.md 2-4）
 *   - 依存は既存の @anthropic-ai/sdk を使う（新規依存は追加しない）
 */
import Anthropic from "@anthropic-ai/sdk";

/** 監査に使うモデル（最新かつ最も高性能な Claude Opus） */
const MODEL = "claude-opus-5";
/**
 * 思考の深さの既定値。claude-opus-5 は thinking がデフォルト ON で、既定の effort は high。
 * 監査は多段推論が要るので思考は残すが、high は過剰なため medium に下げる。
 *
 * 監査ごとに上書きできる（opts.effort）。Workers の waitUntil には実行時間の上限があり、
 * 出力量の多い要件レビューは medium では完了前に打ち切られることを本番で実測したため
 * （2026-07-31）、レビュー側は low を指定している。
 */
const DEFAULT_EFFORT = "medium";
/**
 * 出力上限。max_tokens は「思考 + 応答」の合計上限であることに注意。
 * 思考で使い切って JSON が途中で切れると監査失敗になるため、指摘一覧の想定長より広く取る。
 */
const DEFAULT_MAX_TOKENS = 24000;
/**
 * effort は SDK 0.30 の型に無いため、リクエストへは追加キーとして混ぜる
 * （未知のキーはボディにそのまま渡る）。SDK を上げたら直接指定に戻せる。
 */
function outputConfig(effort: string): Record<string, unknown> {
  return { output_config: { effort } };
}

/**
 * 監査失敗を表す。LLM 呼び出しまたは JSON パースがリトライ上限まで失敗したとき投げる。
 * 呼び出し側はこれを捕捉して結果を書かない（`問題なし` にしてはならない）。
 */
export class AuditFailure extends Error {
  constructor(
    message: string,
    override readonly cause?: unknown
  ) {
    super(message);
    this.name = "AuditFailure";
  }
}

/** content ブロックからテキストだけを連結する */
function collectText(content: Array<{ type: string; text?: string }>): string {
  return content
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("");
}

/**
 * LLM 応答から JSON 本体を取り出す。
 * ```json フェンスや前置き・後置きの散文を許容し、最初の { から最後の } までを返す。
 */
export function extractJson(raw: string): string {
  let s = raw.trim();
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence && fence[1]) s = fence[1].trim();
  const first = s.indexOf("{");
  const last = s.lastIndexOf("}");
  if (first !== -1 && last !== -1 && last > first) {
    return s.slice(first, last + 1);
  }
  return s;
}

/** レスポンスの usage を安全に取り出す（SDK 0.30 の型に無いフィールドも拾う） */
function usageOf(res: unknown): Record<string, number> {
  const u = (res as { usage?: Record<string, unknown> })?.usage;
  if (!u) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(u)) {
    if (typeof v === "number") out[k] = v;
  }
  return out;
}

/**
 * system + user プロンプトで LLM を呼び、JSON をパースして返す。
 * パース失敗時は最大 (attempts-1) 回リトライ。全て失敗したら AuditFailure を投げる。
 *
 * 各試行の所要時間とトークン消費をログに出す。Workers の waitUntil には実行時間の上限が
 * あり、超えるとログを残さず打ち切られる（2026-07-31 に本番で実測）。どこで時間を使って
 * いるかを数字で押さえるための計測。D-4 の品質・コスト測定の下地も兼ねる。
 *
 * @param apiKey  Anthropic API キー（env 経由。ここでログに出さない）
 * @param system  役割・判定ルールを定義するシステムプロンプト
 * @param user    監査対象を埋め込んだユーザープロンプト
 */
export async function auditJson<T>(
  apiKey: string,
  system: string,
  user: string,
  opts: {
    maxTokens?: number;
    attempts?: number;
    label?: string;
    /** 思考の深さ。出力量が多く時間のかかる監査は下げる */
    effort?: string;
    /** モデル。既定は claude-opus-5 */
    model?: string;
  } = {}
): Promise<T> {
  const attempts = opts.attempts ?? 3; // 初回 + 2 リトライ
  const label = opts.label ?? "audit";
  const effort = opts.effort ?? DEFAULT_EFFORT;
  const model = opts.model ?? MODEL;
  const client = new Anthropic({ apiKey });
  let lastErr: unknown;

  for (let i = 0; i < attempts; i++) {
    let text = "";
    const startedAt = Date.now();
    try {
      const res = await client.messages.create({
        model,
        max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
        system,
        messages: [{ role: "user", content: user }],
        ...outputConfig(effort),
      });
      console.log("[anthropic] LLM 応答", {
        label,
        attempt: i + 1,
        ms: Date.now() - startedAt,
        model,
        effort,
        promptChars: system.length + user.length,
        ...usageOf(res),
      });
      text = collectText(res.content as Array<{ type: string; text?: string }>);
    } catch (err) {
      // ネットワーク／API エラー（SDK が 429/5xx は内部リトライ済み）。次の試行へ
      console.error("[anthropic] LLM 呼び出し失敗", {
        label,
        attempt: i + 1,
        ms: Date.now() - startedAt,
        reason: err instanceof Error ? err.message : "unknown",
      });
      lastErr = err;
      continue;
    }
    try {
      return JSON.parse(extractJson(text)) as T;
    } catch (err) {
      console.error("[anthropic] JSON パース失敗", {
        label,
        attempt: i + 1,
        responseChars: text.length,
      });
      lastErr = err; // JSON パース失敗 → リトライ
    }
  }
  throw new AuditFailure("LLM 監査に失敗しました（リトライ上限に到達）", lastErr);
}
