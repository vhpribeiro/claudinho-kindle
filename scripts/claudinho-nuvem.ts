// Publica (ou atualiza) o painel no Cloudflare e liga o Claude Code deste computador a ele.
// As chaves são criadas na primeira vez e reaproveitadas; ficam em .data/nuvem.json, fora do git.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { randomBytes, randomInt } from "crypto";
import { join } from "path";

const WRANGLER = "wrangler@4.177.0";
const root = join(import.meta.dir, ".."), data = join(root, ".data"), conf = join(data, "nuvem.json");
const saidas = join(data, "wrangler-saida.ndjson"), segredos = join(data, "segredos.json");
const fail = (m: string): never => { console.error(`\n✗ ${m}`); process.exit(1); };

const node = Bun.which("node") ? Bun.spawnSync(["node", "-v"]).stdout.toString().trim() : "";
const [maj, min] = node.replace("v", "").split(".").map(Number);
if (!node || maj < 22 || (maj === 22 && min < 19)) fail("Precisa do Node 22.19 ou mais novo. No Mac: brew install node");

mkdirSync(data, { recursive: true });
const old = existsSync(conf) ? JSON.parse(readFileSync(conf, "utf-8")) : {};
const abc = "abcdefghjkmnpqrstuvwxyz23456789"; // sem letras parecidas: você vai digitar no Kindle
const chave = old.chave || Array.from({ length: 12 }, () => abc[randomInt(abc.length)]).join("");
const token = old.token || randomBytes(32).toString("hex");

rmSync(saidas, { force: true });
// Com o Strava conectado (scripts/claudinho-strava.ts), a nuvem busca o treino sozinha
const strava = join(data, "strava.json");
const extra = existsSync(strava) ? { STRAVA: readFileSync(strava, "utf-8") } : {};
writeFileSync(segredos, JSON.stringify({ CHAVE: chave, TOKEN: token, ...extra }), { mode: 0o600 });
let code: number;
try {
  code = Bun.spawnSync(["npx", "--yes", WRANGLER, "deploy", "--secrets-file", segredos], {
    cwd: join(root, "nuvem"), stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: saidas },
  }).exitCode;
} finally { rmSync(segredos, { force: true }); }
if (code !== 0) fail("A publicação falhou. Copie a mensagem acima e mande para o Claude.");

const url = readFileSync(saidas, "utf-8").split("\n").filter(Boolean).map(l => JSON.parse(l))
  .filter(l => l.type === "deploy").flatMap(l => l.targets || []).find((t: string) => t.includes(".workers.dev"))
  || fail("Publicou, mas não achei o endereço. Copie a mensagem acima e mande para o Claude.");
const base = (url.startsWith("http") ? url : `https://${url}`).replace(/\/$/, "");
writeFileSync(conf, JSON.stringify({ url: base, chave, token }, null, 2), { mode: 0o600 });
for (const f of ["enviado-uso.json", "enviado-sessao.json", "uso-tentativa.json"]) rmSync(join(data, f), { force: true });

console.log(`\n✓ Painel no ar! Abra no Kindle (e não compartilhe, quem tiver o endereço vê o painel):\n\n   ${base}/${chave}\n`);
