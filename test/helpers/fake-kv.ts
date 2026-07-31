/**
 * テスト用の最小 KV フェイク。
 * ジョブキューが list / delete を使うため、冪等性テスト時代の get/put だけでは足りない。
 * 本物と同じく list は辞書順でキーを返す（投入順の再現に必要）。
 */
export function fakeKv() {
  const map = new Map<string, string>();
  return {
    async get(k: string): Promise<string | null> {
      return map.get(k) ?? null;
    },
    async put(k: string, v: string, _opts?: { expirationTtl?: number }): Promise<void> {
      map.set(k, v);
    },
    async delete(k: string): Promise<void> {
      map.delete(k);
    },
    async list(opts?: { prefix?: string; limit?: number }) {
      const prefix = opts?.prefix ?? "";
      const names = [...map.keys()].filter((k) => k.startsWith(prefix)).sort();
      const limited = opts?.limit ? names.slice(0, opts.limit) : names;
      return { keys: limited.map((name) => ({ name })), list_complete: true, cursor: undefined };
    },
    /** テスト用: 現在の中身を覗く */
    _dump(): Map<string, string> {
      return map;
    },
  };
}
