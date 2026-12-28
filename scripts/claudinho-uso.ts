// Lê o uso do plano mandando uma mensagem mínima ao Claude (Haiku, sem ferramentas) e envia ao painel.
// À mão: bun scripts/claudinho-uso.ts     Pelo hook: "auto" (espera um pouco e desiste se o Terminal já informou).
// Usa o rate_limit_event do stream-json, que não é documentado e pode mudar em outra versão.
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { DATA, readJson, sendUsage } from "./claudinho-envio";

const auto = process.argv[2] === "auto";
const finish = (msg: string, ok: boolean): never => {
  mkdirSync(DATA, { recursive: true });
  writeFileSync(join(DATA, "uso.log"), `${new Date().toLocaleString("pt-BR")} ${msg}\n`);
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  process.exit(ok ? 0 : 1);
};

if (auto) {
  await Bun.sleep(Number(process.env.CLAUDINHO_ESPERA_MS ?? 15_000));
  if (Date.now() - (readJson("uso-lido.json").ts || 0) < 60e3) process.exit(0);
}

// O app não herda o PATH do Terminal, então procura nos lugares de costume
const claude = [process.env.CLAUDINHO_CLAUDE, Bun.which("claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude",
  join(homedir(), ".local/bin/claude"), join(homedir(), ".claude/local/claude")].find(p => p && existsSync(p));
if (!claude) finish("Não achei o comando claude. Ele abre no Terminal?", false);

// Ambiente limpo, como o de um Terminal novo: sem variáveis da sessão do app nem chave de API
const env: Record<string, string> = { CLAUDINHO_LENDO: "1" };
for (const [k, v] of Object.entries(process.env)) if (v && (k === "CLAUDE_CONFIG_DIR" || !/^(CLAUDE|ANTHROPIC)/.test(k))) env[k] = v;
env.CLAUDINHO_LENDO = "1";

const cwd = join(tmpdir(), "claudinho-uso");
mkdirSync(cwd, { recursive: true });
const p = Bun.spawnSync([claude!, "-p", "Responda só: ok", "--model", "haiku", "--output-format", "stream-json", "--verbose",
  "--max-turns", "1", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--settings", '{"disableAllHooks":true}'],
  { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 60_000 });

const events = p.stdout.toString().split("\n").flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
const info = events.filter(e => e.type === "rate_limit_event").map(e => e.rate_limit_info).pop();
if (!info) {
  const why = events.find(e => e.type === "result")?.result || p.stderr.toString().trim() || `saída ${p.exitCode}`;
  finish(`O Claude não informou os limites: ${String(why).slice(0, 300)}`, false);
}
const win = (w: any) => typeof w?.utilization === "number"
  ? { used_percentage: Math.round(w.utilization * 1000) / 10, resets_at: w.resetsAt } : undefined;
const limits = { five_hour: win(info.unifiedWindows?.five_hour), seven_day: win(info.unifiedWindows?.seven_day) };
if (!limits.five_hour && !limits.seven_day) finish("Os limites vieram em um formato que não conheço.", false);

const sent = await sendUsage(limits);
const pct = (w: any) => w ? `${Math.round(w.used_percentage)}%` : "--";
const ok = !!sent?.some(r => r.status === "fulfilled") && (!existsSync(join(DATA, "nuvem.json")) || sent[1].status === "fulfilled");
finish(`sessão ${pct(limits.five_hour)}, semana ${pct(limits.seven_day)}${ok ? ", enviado ao painel" : ", mas não consegui enviar ao painel"}`, ok);
