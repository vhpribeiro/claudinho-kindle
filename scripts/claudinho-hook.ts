// Chamado pelo Claude Code. "hook" = evento de sessão; "statusline" = limites de uso.
// Nunca atrapalha o Claude Code: se o painel estiver fora do ar, sai em silêncio.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";

const DATA = join(import.meta.dir, "..", ".data");
const mode = process.argv[2];
const raw = await Bun.stdin.text();
let d: any = {};
try { d = JSON.parse(raw); } catch {}

const post = (url: string, body: any, ms: number, headers = {}) =>
  fetch(url, { method: "POST", body: JSON.stringify(body), headers, signal: AbortSignal.timeout(ms) });

async function toLocal() {
  await post("http://127.0.0.1:3456/claudinho", mode === "statusline"
    ? { rate_limits: d.rate_limits }
    : { hook_event_name: d.hook_event_name, session_id: d.session_id, tool_name: d.tool_name,
        tool_input: d.tool_input && { file_path: d.tool_input.file_path, notebook_path: d.tool_input.notebook_path,
          description: d.tool_input.description, pattern: d.tool_input.pattern, query: d.tool_input.query } }, 800);
}

/** Nuvem: só porcentagens e estado (nada de arquivo, comando ou projeto), e só quando muda ou a cada 5 min. */
async function toCloud() {
  const conf = join(DATA, "nuvem.json");
  if (!existsSync(conf)) return;
  const { url, token } = JSON.parse(readFileSync(conf, "utf-8"));
  let body: any, news: string, slot: string;
  if (mode === "statusline") {
    const win = (w: any) => w && { used_percentage: w.used_percentage, resets_at: w.resets_at };
    const five_hour = win(d.rate_limits?.five_hour), seven_day = win(d.rate_limits?.seven_day);
    if (!five_hour && !seven_day) return;
    body = { rate_limits: { five_hour, seven_day } }; news = JSON.stringify(body); slot = "uso";
  } else {
    const state: Record<string, string> = { UserPromptSubmit: "working", PreToolUse: "working", PostToolUse: "working",
      Notification: "waiting", Stop: "done", SessionEnd: "end" };
    news = state[d.hook_event_name]; if (!news) return;
    slot = createHash("sha256").update(String(d.session_id)).digest("hex").slice(0, 12);
    body = { hook_event_name: news === "working" ? "UserPromptSubmit" : d.hook_event_name, session_id: slot };
  }
  const mark = join(DATA, `enviado-${slot === "uso" ? "uso" : "sessao"}.json`);
  let last: any = {}; try { last = JSON.parse(readFileSync(mark, "utf-8")); } catch {}
  if (last.slot === slot && last.news === news && Date.now() - last.ts < 5 * 60e3) return;
  const r = await post(`${url}/evento`, body, 3000, { Authorization: `Bearer ${token}` });
  if (!r.ok) return;
  mkdirSync(DATA, { recursive: true });
  writeFileSync(mark, JSON.stringify({ slot, news, ts: Date.now() }));
}
await Promise.allSettled([toLocal(), toCloud()]);

if (mode === "statusline") {
  const orig = join(DATA, "statusline-original.txt");
  if (existsSync(orig)) { // mantém a statusline que você já tinha
    const shell = process.platform === "win32" ? ["cmd", "/c"] : ["sh", "-c"];
    const r = Bun.spawnSync([...shell, readFileSync(orig, "utf-8")], { stdin: Buffer.from(raw), stdout: "pipe" });
    process.stdout.write(r.stdout);
  } else {
    const p = (w: any) => w?.used_percentage == null ? "--" : Math.round(w.used_percentage) + "%";
    console.log(`${d.model?.display_name || "Claude"} | 5h ${p(d.rate_limits?.five_hour)} | semana ${p(d.rate_limits?.seven_day)}`);
  }
}
