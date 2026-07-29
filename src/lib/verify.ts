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
 * 実装は差し替え可能にする（KV / Durable Objects / テスト用フェイク）。
 */
export interface IdempotencyStore {
  /** 既に処理済みなら true。未処理なら記録して false を返す */
  seen(eventId: string): Promise<boolean>;
}

/**
 * Cloudflare KV による冪等性ストア。
 * 二重配信対策の保険（無限ループ防止の本体はステータス値の不一致）。
 * get→put は原子的でないが、保険用途では許容する。TTL 経過後は自然に失効。
 */
export class KvIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly kv: KVNamespace,
    private readonly ttlSeconds = 86400
  ) {}

  async seen(eventId: string): Promise<boolean> {
    const key = `evt:${eventId}`;
    if (await this.kv.get(key)) return true;
    await this.kv.put(key, "1", { expirationTtl: this.ttlSeconds });
    return false;
  }
}
