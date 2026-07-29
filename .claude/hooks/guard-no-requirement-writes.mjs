#!/usr/bin/env node
/**
 * PreToolUse フック: sorena の中核思想「要件を書かない」を機械的に守る。
 *
 * Notion への書き込みで、レビュー対象の「本文」「受入条件」プロパティを
 * 更新しようとするコードが混入していないかを検査する。
 * sorena が書いてよいのは監査結果（レビュー結果・レビューコメント・
 * レビュー指摘一覧・仮定数・整合性チェック結果・矛盾メモ・ステータス・
 * レビュー実施日時）だけ。
 *
 * これは静的なヒューリスティックであり完全ではないが、
 * 「うっかり要件を上書きする実装」を早期に止めるための安全網。
 */
import { readFileSync } from "node:fs";

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

const payload = (() => {
  try {
    return JSON.parse(readStdin() || "{}");
  } catch {
    return {};
  }
})();

const input = payload.tool_input ?? {};
const path = input.file_path ?? input.path ?? "";
const text = [input.content, input.new_string, input.new_str].filter(Boolean).join("\n");

if (!text) process.exit(0);

// Notion 書き込み系のコードだけを対象にする（誤検知を減らす）
const looksLikeNotionWrite =
  /notion/i.test(text) &&
  /(update_page|updatePage|pages\.update|properties\s*:)/.test(text);

if (!looksLikeNotionWrite) process.exit(0);

// 保護対象プロパティ名（要件そのもの）を書き込みキーにしていないか
const forbiddenKeys = ["本文", "受入条件"];
const violations = [];

for (const key of forbiddenKeys) {
  // "本文": { ... } のようにプロパティ書き込みのキーとして現れるか
  const asWriteKey = new RegExp(`["'\`]${key}["'\`]\\s*:`);
  if (asWriteKey.test(text)) {
    violations.push(key);
  }
}

if (violations.length > 0) {
  process.stderr.write(
    `[guard-no-requirement-writes] sorena は要件を書き換えません。` +
      `次のプロパティへの書き込みは禁止です: ${violations.join(", ")}\n` +
      `sorena の出力は「指摘」であって「要件」ではありません（CLAUDE.md 2-1）。\n` +
      `書き込んでよいのは監査結果プロパティのみ（レビュー結果 / レビューコメント / ` +
      `レビュー指摘一覧 / 仮定数 / 整合性チェック結果 / 矛盾メモ / ステータス / レビュー実施日時）。\n` +
      `(対象ファイル: ${path})\n`
  );
  process.exit(2);
}

process.exit(0);
