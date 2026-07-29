#!/usr/bin/env node
/**
 * PreToolUse フック: Edit/Write の内容に秘密情報らしき文字列が
 * 直書きされていたらブロックする。
 *
 * Claude Code はフックへ stdin で JSON を渡す。exit code 2 で
 * ツール実行をブロックし、stderr の内容が Claude にフィードバックされる。
 */
import { readFileSync } from "node:fs";

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

const raw = readStdin();
let payload = {};
try {
  payload = JSON.parse(raw || "{}");
} catch {
  process.exit(0); // 解釈できなければ素通し（フックで壊さない）
}

const input = payload.tool_input ?? {};
// Edit は new_string / content、Write は content を持つ場合がある
const text = [input.content, input.new_string, input.new_str]
  .filter(Boolean)
  .join("\n");

if (!text) process.exit(0);

const patterns = [
  { re: /secret_[A-Za-z0-9]{20,}/, label: "Notion internal integration token (secret_...)" },
  { re: /ntn_[A-Za-z0-9]{20,}/, label: "Notion token (ntn_...)" },
  { re: /sk-ant-[A-Za-z0-9-]{20,}/, label: "Anthropic API key (sk-ant-...)" },
  { re: /['"]?token['"]?\s*[:=]\s*['"][A-Za-z0-9_-]{12,}['"]/i, label: "hardcoded token literal" },
  { re: /AKIA[0-9A-Z]{16}/, label: "AWS access key id" },
];

const hits = patterns.filter((p) => p.re.test(text));

if (hits.length > 0) {
  const list = hits.map((h) => `  - ${h.label}`).join("\n");
  process.stderr.write(
    `[guard-secrets] 秘密情報らしき値が直書きされています。環境変数(env)/Secrets 経由にしてください:\n${list}\n` +
      `CLAUDE.md の 2-4 を参照。\n`
  );
  process.exit(2); // ブロック
}

process.exit(0);
