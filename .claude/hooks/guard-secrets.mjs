#!/usr/bin/env node
/**
 * PreToolUse フック: 秘密情報らしき文字列の露出をブロックする。
 *
 * 対象:
 *   - Edit/Write の内容（ファイルへの直書き）
 *   - Bash のコマンド文字列（引数として値を渡す事故。例: wrangler secret put <値>）
 *
 * Bash を対象に含めた理由（2026-07-30 の実地事故）:
 *   `wrangler secret put` は引数が「名前」で、値は対話プロンプトに入れる。
 *   値を引数に渡すと、値がシークレット名として登録され `secret list` に平文で出る。
 *
 * 限界: このフックが止められるのはツール経由の実行のみ。別のターミナルで
 * 直接打ったコマンドや、その出力を貼る操作は止められない。CLAUDE.md 2-4 の運用ルールで補う。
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
const fileText = [input.content, input.new_string, input.new_str].filter(Boolean).join("\n");
// Bash はコマンド文字列
const command = typeof input.command === "string" ? input.command : "";

if (!fileText && !command) process.exit(0);

/** 値そのものが判別できる高信頼パターン。ファイル内容・コマンドの両方に適用する */
const strongPatterns = [
  { re: /secret_[A-Za-z0-9]{20,}/, label: "Notion internal integration token (secret_...)" },
  { re: /ntn_[A-Za-z0-9]{20,}/, label: "Notion token (ntn_...)" },
  { re: /sk-ant-[A-Za-z0-9_-]{20,}/, label: "Anthropic API key (sk-ant-...)" },
  { re: /AKIA[0-9A-Z]{16}/, label: "AWS access key id" },
];

/** ファイル内容にのみ適用する緩いパターン（コマンドでは誤検知が多いため除外） */
const fileOnlyPatterns = [
  { re: /['"]?token['"]?\s*[:=]\s*['"][A-Za-z0-9_-]{12,}['"]/i, label: "hardcoded token literal" },
];

// 例外: `wrangler secret delete` は「値が名前として登録されてしまった」ものを消すために
// 値そのものを引数に取る必要がある。後片付けを妨げないためコマンド走査から除外する。
const isSecretDelete = /wrangler\s+secret\s+delete\s/.test(command);
const scanCommand = command && !isSecretDelete;

const hits = [];
for (const p of strongPatterns) {
  if (fileText && p.re.test(fileText)) hits.push({ ...p, where: "ファイル内容" });
  else if (scanCommand && p.re.test(command)) hits.push({ ...p, where: "コマンド引数" });
}
for (const p of fileOnlyPatterns) {
  if (fileText && p.re.test(fileText)) hits.push({ ...p, where: "ファイル内容" });
}

// `wrangler secret put` に名前ではなく値らしきものを渡していないか
// （引数は名前。値は対話プロンプトに入れる。取り違えると値がシークレット名になる）
const secretPut = command.match(/wrangler\s+secret\s+put\s+(\S+)/);
if (secretPut) {
  const arg = secretPut[1].replace(/^["']|["']$/g, "");
  const looksLikeValue =
    /^(ntn_|secret_|sk-ant-|AKIA)/.test(arg) || /^[0-9a-f]{32,}$/i.test(arg);
  // 環境変数名は英大文字・数字・アンダースコアのみという慣習で判定
  const looksLikeName = /^[A-Z][A-Z0-9_]*$/.test(arg);
  if (looksLikeValue && !looksLikeName) {
    hits.push({
      label:
        "wrangler secret put の引数が「値」に見えます。引数はシークレット名（例: NOTION_TOKEN）で、" +
        "値は実行後の対話プロンプトに入れてください",
      where: "コマンド引数",
    });
  }
}

if (hits.length > 0) {
  const list = hits.map((h) => `  - [${h.where}] ${h.label}`).join("\n");
  process.stderr.write(
    `[guard-secrets] 秘密情報らしき値が露出しています。env / Secrets 経由にしてください:\n${list}\n` +
      `CLAUDE.md の 2-4 を参照。\n`
  );
  process.exit(2); // ブロック
}

process.exit(0);
