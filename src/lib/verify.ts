/**
 * Webhook の検証と冪等性。
 * 自動化 Webhook には認証機構がないため、URL のトークンで自衛する。
 */

/** クエリの token と環境変数の WEBHOOK_TOKEN を定数時間で比較する */
export function verifyToken(
  provided: string | undefined,
  expected: string | undefined
): boolean {
  if (!provided || !expected) return false;
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * event_id による冪等性チェックのインターフェース。
 * Cloudflare では KV / Durable Objects で実装する想定。
 * ここではインターフェースだけ定義し、実装は差し替え可能にする。
 */
export interface IdempotencyStore {
  /** 既に処理済みなら true。未処理なら記録して false を返す */
  seen(eventId: string): Promise<boolean>;
}
