// Chamado pelo Claude Code. "hook" = evento de sessão; "statusline" = limites de uso.
// Nunca atrapalha o Claude Code: se o painel estiver desligado, sai em silêncio.
import { existsSync, readFileSync } from "fs";
import { join } from "path";

const mode = process.argv[2];
const raw = await Bun.stdin.text();
let d: any = {};
try { d = JSON.parse(raw); } catch {}

const body = mode === "statusline"
  ? { rate_limits: d.rate_limits }
  : { hook_event_name: d.hook_event_name, session_id: d.session_id, tool_name: d.tool_name,
      tool_input: d.tool_input && { file_path: d.tool_input.file_path, notebook_path: d.tool_input.notebook_path,
        description: d.tool_input.description, pattern: d.tool_input.pattern, query: d.tool_input.query } };
try {
  await fetch("http://127.0.0.1:3456/claudinho", { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(800) });
} catch {}

if (mode === "statusline") {
  const orig = join(import.meta.dir, "..", ".data", "statusline-original.txt");
  if (existsSync(orig)) { // mantém a statusline que você já tinha
    const shell = process.platform === "win32" ? ["cmd", "/c"] : ["sh", "-c"];
    const r = Bun.spawnSync([...shell, readFileSync(orig, "utf-8")], { stdin: Buffer.from(raw), stdout: "pipe" });
    process.stdout.write(r.stdout);
  } else {
    const p = (w: any) => w?.used_percentage == null ? "--" : Math.round(w.used_percentage) + "%";
    console.log(`${d.model?.display_name || "Claude"} | 5h ${p(d.rate_limits?.five_hour)} | semana ${p(d.rate_limits?.seven_day)}`);
  }
}
