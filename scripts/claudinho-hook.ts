// Chamado pelo Claude Code. "hook" = evento de sessão; "statusline" = limites de uso.
// Nunca atrapalha o Claude Code: se o painel estiver fora do ar, sai em silêncio.
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { DATA, readJson, sendEvent, sendUsage, writeJson } from "./claudinho-envio";

const EVERY = 15 * 60e3; // intervalo mínimo entre leituras automáticas do uso
const mode = process.argv[2];
const raw = await Bun.stdin.text();
let d: any = {};
try { d = JSON.parse(raw); } catch {}

try { await (mode === "statusline" ? sendUsage(d.rate_limits) : sendEvent(d)); } catch {}

// Só a linha de rodapé do Terminal informa o uso. No app, quando uma resposta termina, lê por conta própria.
if (mode === "hook" && d.hook_event_name === "Stop" && !process.env.CLAUDINHO_LENDO) {
  try {
    const now = Date.now(), old = (f: string) => now - (readJson(f).ts || 0) > EVERY;
    if (old("uso-lido.json") && old("uso-tentativa.json")) {
      writeJson("uso-tentativa.json", { ts: now });
      Bun.spawn([process.execPath, join(import.meta.dir, "claudinho-uso.ts"), "auto"],
        { stdio: ["ignore", "ignore", "ignore"], detached: true }).unref();
    }
  } catch {}
}

if (mode === "statusline") {
  // Linha de uso sempre aparece; a statusline que você já tinha (ex.: Orca) vem embaixo, se imprimir algo.
  const p = (w: any) => w?.used_percentage == null ? "--" : Math.round(w.used_percentage) + "%";
  const at = (w: any) => {
    if (!w?.resets_at) return "";
    const t = new Date(typeof w.resets_at === "number" ? w.resets_at * 1000 : w.resets_at);
    return isNaN(+t) ? "" : ` (zera ${t.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Campo_Grande" })})`;
  };
  const rl = d.rate_limits, ctx = d.context_window?.used_percentage;
  const parts = [d.model?.display_name || "Claude", `5h ${p(rl?.five_hour)}${at(rl?.five_hour)}`, `semana ${p(rl?.seven_day)}`];
  if (ctx != null) parts.push(`contexto ${Math.round(ctx)}%`);
  console.log(parts.join(" | "));

  const orig = join(DATA, "statusline-original.txt");
  if (existsSync(orig)) {
    const shell = process.platform === "win32" ? ["cmd", "/c"] : ["sh", "-c"];
    const r = Bun.spawnSync([...shell, readFileSync(orig, "utf-8")], { stdin: Buffer.from(raw), stdout: "pipe" });
    if (r.stdout.toString().trim()) process.stdout.write(r.stdout);
  }
}
