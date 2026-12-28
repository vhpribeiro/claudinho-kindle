// Liga (ou, com "remover", desliga) o painel no ~/.claude/settings.json, com backup antes.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";

const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const file = join(dir, "settings.json");
const data = join(import.meta.dir, "..", ".data");
const orig = join(data, "statusline-original.txt");
const q = (s: string) => `"${s.replace(/\\/g, "/")}"`;
const cmd = (mode: string) => `${q(process.execPath)} ${q(join(import.meta.dir, "claudinho-hook.ts"))} ${mode}`;
const mine = (c?: string) => !!c && c.includes("claudinho-hook.ts");
const EVENTS = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Notification", "Stop", "SessionEnd"];

mkdirSync(dir, { recursive: true }); mkdirSync(data, { recursive: true });
const s: any = existsSync(file) ? JSON.parse(readFileSync(file, "utf-8")) : {};
if (existsSync(file)) copyFileSync(file, `${file}.backup-${Date.now()}`);

s.hooks ||= {};
for (const ev of EVENTS) { // tira só o que é nosso, preserva os seus hooks
  s.hooks[ev] = (s.hooks[ev] || []).map((g: any) => ({ ...g, hooks: (g.hooks || []).filter((h: any) => !mine(h.command)) }))
    .filter((g: any) => g.hooks.length);
  if (!s.hooks[ev].length) delete s.hooks[ev];
}

if (process.argv[2] === "remover") {
  if (mine(s.statusLine?.command)) {
    if (existsSync(orig)) { s.statusLine.command = readFileSync(orig, "utf-8"); rmSync(orig); } else delete s.statusLine;
  }
  if (!Object.keys(s.hooks).length) delete s.hooks;
} else {
  for (const ev of EVENTS) (s.hooks[ev] ||= []).push({ hooks: [{ type: "command", command: cmd("hook"), timeout: 5 }] });
  if (s.statusLine?.command && !mine(s.statusLine.command)) writeFileSync(orig, s.statusLine.command);
  s.statusLine = { ...s.statusLine, type: "command", command: cmd("statusline") };
}
writeFileSync(file, JSON.stringify(s, null, 2) + "\n");
console.log(`Pronto: ${file} atualizado. Reinicie as sessões abertas do Claude Code.`);
