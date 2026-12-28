// Conecta o painel ao seu Strava (uma vez). Guarda as chaves em .data/strava.json, fora do git.
// Antes: crie um app grátis em https://www.strava.com/settings/api com "Authorization Callback Domain" = localhost.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { fetchTreino, stravaToken, type StravaAuth } from "../claudinho-core";
import cfg from "../claudinho.config.json";

const data = join(import.meta.dir, "..", ".data"), file = join(data, "strava.json"), PORT = 8723;
const fail = (m: string): never => { console.error(`\n✗ ${m}`); process.exit(1); };
const old: Partial<StravaAuth> = existsSync(file) ? JSON.parse(readFileSync(file, "utf-8")) : {};

const client_id = (prompt(`Client ID do app no Strava${old.client_id ? ` [${old.client_id}]` : ""}:`) || old.client_id || "").trim();
const client_secret = (prompt(`Client Secret${old.client_secret ? " [o mesmo de antes]" : ""}:`) || old.client_secret || "").trim();
if (!client_id || !client_secret) fail("Precisa do Client ID e do Client Secret (em strava.com/settings/api).");

const redirect = `http://localhost:${PORT}/`;
const code = await new Promise<string>((resolve, reject) => {
  const server = Bun.serve({ port: PORT, hostname: "127.0.0.1", fetch(req) {
    const u = new URL(req.url), c = u.searchParams.get("code");
    if (u.pathname !== "/") return new Response("", { status: 404 });
    setTimeout(() => server.stop(), 100);
    if (!c) { reject(new Error(u.searchParams.get("error") || "sem código")); return new Response("Não autorizado. Pode fechar esta aba."); }
    if (!(u.searchParams.get("scope") || "").includes("activity:read")) { reject(new Error("faltou marcar a permissão de ver as atividades")); return new Response("Faltou a permissão de atividades. Rode de novo."); }
    resolve(c); return new Response("Pronto! Pode fechar esta aba e voltar ao terminal.");
  } });
  const url = `https://www.strava.com/oauth/authorize?client_id=${encodeURIComponent(client_id)}&response_type=code` +
    `&redirect_uri=${encodeURIComponent(redirect)}&approval_prompt=auto&scope=activity:read_all`;
  console.log(`\nAbrindo o Strava no navegador para você autorizar. Se não abrir, cole este endereço:\n\n   ${url}\n`);
  Bun.spawn([process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open", url], { stdio: ["ignore", "ignore", "ignore"] });
}).catch(e => fail(`O Strava não autorizou: ${e.message}`));

const r = await fetch("https://www.strava.com/oauth/token", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ client_id, client_secret, code, grant_type: "authorization_code" }),
});
if (!r.ok) fail(`O Strava recusou o código (HTTP ${r.status}). Confira o Client Secret.`);
const t: any = await r.json();
const auth = await stravaToken({ client_id, client_secret, refresh_token: t.refresh_token, access_token: t.access_token, expires_at: t.expires_at });
mkdirSync(data, { recursive: true });
writeFileSync(file, JSON.stringify({ ...auth, at: Date.now() }, null, 2), { mode: 0o600 });

const treino = await fetchTreino(auth.access_token!, cfg.fuso);
console.log(`\n✓ Strava conectado. ${treino.ultimo ? `Último treino: ${treino.ultimo.esporte} em ${treino.ultimo.dia}.` : "Nenhum treino nas últimas 12 semanas."}`);
console.log(existsSync(join(data, "nuvem.json"))
  ? "  Rode bun scripts/claudinho-nuvem.ts para levar o treino ao painel na nuvem, e reinicie o bun server.ts se usar o local."
  : "  Reinicie o bun server.ts para o treino aparecer no painel.");
