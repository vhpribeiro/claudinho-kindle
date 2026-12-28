/** Painel do Claudinho no servidor local (server.ts). O desenho fica em claudinho-core.ts. */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { applyEvent, fetchNfl, fetchTreino, fetchWeather, renderBody, renderPage, spritePng, stravaToken, type Painel } from "./claudinho-core";
import cfg from "./claudinho.config.json";

const DATA = join(import.meta.dir, ".data"), FILE = join(DATA, "claudinho.json"), BASE = "/claudinho";
let painel: Painel = { sessions: {} };
try { painel = JSON.parse(readFileSync(FILE, "utf-8")); } catch {}

export function claudinhoEvent(e: any) {
  applyEvent(painel, e);
  try {
    mkdirSync(DATA, { recursive: true });
    writeFileSync(FILE, JSON.stringify(painel));
  } catch (err) { console.error("claudinho: não salvou o estado:", err); }
}

function every(minutes: number, name: string, fn: () => Promise<void>) {
  const run = () => fn().then(
    () => setTimeout(run, minutes * 60e3),
    e => { console.error(`claudinho: ${name} falhou (tento de novo em 2 min): ${e.message}`); setTimeout(run, 120e3); });
  run();
}
// As variáveis de ambiente servem para testar sem internet
every(20, "tempo", async () => { painel.weather = await fetchWeather(cfg, process.env.CLAUDINHO_METEO_URL); painel.weatherTs = Date.now(); });
every(10, "NFL", async () => { painel.nfl = await fetchNfl(process.env.CLAUDINHO_NFL_URL); painel.nflTs = Date.now(); });

// Treino: só com o Strava conectado (bun scripts/claudinho-strava.ts guarda as chaves em .data/strava.json)
const STRAVA = join(DATA, "strava.json");
if (existsSync(STRAVA)) every(30, "Strava", async () => {
  const auth = await stravaToken(JSON.parse(readFileSync(STRAVA, "utf-8")));
  writeFileSync(STRAVA, JSON.stringify(auth, null, 2), { mode: 0o600 }); // o Strava pode trocar o refresh_token
  painel.treino = await fetchTreino(auth.access_token!, cfg.fuso); painel.treinoTs = Date.now();
});

export const claudinhoBody = () => renderBody(painel, cfg, BASE);
export const claudinhoPage = () => renderPage(painel, cfg, BASE);
export const claudinhoSprite = spritePng;
