/** Painel do Claudinho no servidor local (server.ts). O desenho fica em claudinho-core.ts. */
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { applyEvent, fetchNews, fetchWeather, renderBody, renderPage, spritePng, type Painel } from "./claudinho-core";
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
every(20, "notícias", async () => { painel.news = await fetchNews(process.env.CLAUDINHO_RSS_URL || cfg.rss); });

export const claudinhoBody = () => renderBody(painel, cfg, BASE);
export const claudinhoPage = () => renderPage(painel, cfg, BASE);
export const claudinhoSprite = spritePng;
