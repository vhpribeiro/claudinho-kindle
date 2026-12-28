/**
 * Miolo do painel do Claudinho: estado, busca de tempo/notícias e desenho.
 * Não toca em disco nem em servidor, para rodar igual no Mac (claudinho.ts) e na nuvem (nuvem/worker.ts).
 * Sprites de github.com/guithepc/kindle-claude (MIT, ver claudinho-LICENSE.txt).
 */
import { deflateSync, crc32 } from "node:zlib";
import { Buffer } from "node:buffer";
import spriteData from "./claudinho-sprites.json";

const sprites = spriteData as Record<string, string[]>;

export type Config = { cidade: string; latitude: number; longitude: number; fuso: string; rss: string; fonte: string };
type Session = { status: "working" | "waiting" | "done"; tool: string; desc: string; ts: number };
type Window = { pct: number; resets: number };
export type Weather = { now: number; code: number; min: number; max: number; rain: number };
export type Painel = {
  sessions: Record<string, Session>; five?: Window; week?: Window; usageTs?: number;
  weather?: Weather; weatherTs?: number; news?: string[];
};

function describe(inp: any): string {
  const file = inp?.file_path || inp?.notebook_path;
  if (file) return String(file).split(/[\\/]/).pop()!;
  return String(inp?.description || inp?.pattern || inp?.query || "").split("\n")[0].slice(0, 60);
}

export function applyEvent(saved: Painel, e: any) {
  const now = Date.now();
  const rl = e.rate_limits;
  if (rl) {
    const win = (w: any): Window | undefined =>
      typeof w?.used_percentage === "number" ? { pct: w.used_percentage, resets: (w.resets_at || 0) * 1000 } : undefined;
    saved.five = win(rl.five_hour) || saved.five;
    saved.week = win(rl.seven_day) || saved.week;
    saved.usageTs = now;
  }
  const id = String(e.session_id || "?");
  const prev = saved.sessions[id];
  switch (e.hook_event_name) {
    case "PreToolUse": {
      const name = String(e.tool_name || "?").replace(/^mcp__(.+?)__.*/, "mcp:$1");
      saved.sessions[id] = { status: "working", tool: name, desc: describe(e.tool_input), ts: now };
      break;
    }
    case "PostToolUse":
    case "UserPromptSubmit":
      saved.sessions[id] = { status: "working", tool: prev?.tool || "", desc: prev?.desc || "", ts: now };
      break;
    case "Notification": saved.sessions[id] = { status: "waiting", tool: "", desc: "", ts: now }; break;
    case "Stop": saved.sessions[id] = { status: "done", tool: "", desc: "", ts: now }; break;
    case "SessionEnd": delete saved.sessions[id]; break;
  }
  for (const k in saved.sessions) if (now - saved.sessions[k].ts > 6 * 3600e3) delete saved.sessions[k];
}

/** Sessão mais urgente: esperando você > cozinhando > terminou. Parado há 30 min = descansando. */
function current(saved: Painel): Session | null {
  const rank = { waiting: 0, working: 1, done: 2 };
  return Object.values(saved.sessions)
    .filter(s => Date.now() - s.ts < 30 * 60e3)
    .sort((a, b) => rank[a.status] - rank[b.status] || b.ts - a.ts)[0] || null;
}

// ------------------------------------------------------- tempo e notícias
const get = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
};

export const weatherUrl = (cfg: Config) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${cfg.latitude}&longitude=${cfg.longitude}` +
  `&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
  `&forecast_days=1&timezone=${encodeURIComponent(cfg.fuso)}`;

/** Converte e confere a resposta do Open-Meteo (que também pode chegar pelo navegador do Kindle). */
export function parseWeather(d: any): Weather {
  const w = {
    now: d?.current?.temperature_2m, code: d?.current?.weather_code,
    min: d?.daily?.temperature_2m_min?.[0], max: d?.daily?.temperature_2m_max?.[0],
    rain: d?.daily?.precipitation_probability_max?.[0] ?? 0,
  };
  for (const v of Object.values(w)) if (typeof v !== "number" || !(Math.abs(v) <= 200)) throw new Error("previsão inválida");
  return { now: Math.round(w.now), code: w.code, min: Math.round(w.min), max: Math.round(w.max), rain: w.rain };
}

export const fetchWeather = async (cfg: Config, url = weatherUrl(cfg)) => parseWeather(await (await get(url)).json());

function decode(s: string): string {
  const named: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", amp: "&" };
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&(lt|gt|quot|apos|nbsp|amp);/g, (_, n) => named[n]).trim();
}

export async function fetchNews(url: string): Promise<string[]> {
  const xml = await (await get(url)).text();
  const titles = [...xml.matchAll(/<item[\s>][\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/g)].map(m => decode(m[1])).filter(Boolean);
  if (!titles.length) throw new Error("RSS sem manchetes");
  return titles.slice(0, 6);
}

function sky(c: number): string {
  if (c === 0) return "céu limpo";
  if (c <= 2) return "poucas nuvens";
  if (c === 3) return "nublado";
  if (c <= 48) return "neblina";
  if (c <= 57) return "garoa";
  if (c <= 67) return "chuva";
  if (c <= 77) return "neve";
  if (c <= 82) return "pancadas de chuva";
  if (c <= 86) return "neve";
  return "trovoada";
}

// ---------------------------------------------------------------- sprites
export function spritePng(name: string): Uint8Array | null {
  const grid = Object.hasOwn(sprites, name) ? sprites[name] : null;
  if (!grid) return null;
  const S = 8, w = grid[0].length * S, h = grid.length * S;
  const raw = Buffer.alloc((w + 1) * h); // 1 byte de filtro por linha + cinza de 8 bits, fundo preto
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = grid[(y / S) | 0][(x / S) | 0];
    raw[y * (w + 1) + 1 + x] = c === "#" ? 255 : c === "+" ? 136 : 0;
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ----------------------------------------------------------------- página
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clockFor = (fuso: string) => (t: number, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: fuso, ...o }).format(t).replace(/\./g, "");
type Fmt = ReturnType<typeof clockFor>;
const hourOf = (fmt: Fmt, t: number) => fmt(t, { hour: "2-digit", minute: "2-digit" });

function usage(fmt: Fmt, label: string, w: Window | undefined, weekly: boolean): string {
  const now = Date.now();
  const expired = !!w && w.resets > 0 && w.resets < now; // janela virou: o número antigo não vale mais
  const pct = !w ? null : expired ? 0 : Math.round(w.pct);
  const note = !w ? "sem dados ainda" : expired ? "janela zerou" : !w.resets ? ""
    : weekly ? `zera ${fmt(w.resets, { weekday: "short" })} ${hourOf(fmt, w.resets)}` : `zera às ${hourOf(fmt, w.resets)}`;
  const on = pct === null ? 0 : Math.min(20, Math.ceil(pct / 5));
  let cells = "";
  for (let i = 0; i < 20; i++) cells += `<td class="${i < on ? "on" : "off"}"></td>`;
  return `<td class="u"><b class="pct">${pct === null ? "--" : pct + "%"}</b> <span class="lb">${label}</span>` +
    `<table class="bar"><tr>${cells}</tr></table><div class="sm">${note}</div></td>`;
}

/** base = caminho do painel; clientWeather = pede ao navegador do Kindle a previsão, se a do servidor estiver velha. */
export function renderBody(saved: Painel, cfg: Config, base: string, clientWeather = false): string {
  const fmt = clockFor(cfg.fuso), hour = (t: number) => hourOf(fmt, t);
  const now = Date.now(), s = current(saved);
  const weatherAge = now - (saved.weatherTs || 0);
  const weather = weatherAge < 3 * 3600e3 ? saved.weather : undefined;
  const news = saved.news || [];
  let pose = "descansando", title = "Descansando", sub = "nada no fogo";
  if (s?.status === "working") {
    pose = ["sopa", "cebola", "frigideira", "tempero"][Math.floor(now / 120e3) % 4];
    title = "Cozinhando..."; sub = [s.tool, s.desc].filter(Boolean).join(" · ") || "mão na massa";
  } else if (s?.status === "waiting") { pose = "esperando"; title = "Esperando você"; sub = "tem pedido na bancada"; }
  else if (s?.status === "done") { pose = "prato"; title = "Prato pronto!"; sub = `terminou às ${hour(s.ts)}`; }
  const frame = Math.floor(now / 30e3) % 2 + 1;
  const date = fmt(now, { weekday: "short", day: "2-digit", month: "2-digit" }).replace(",", "");

  const w = weather
    ? `<b class="big">${weather.now}°</b> ${sky(weather.code)} <span class="sm">&nbsp; ${weather.min}° a ${weather.max}° · chuva ${weather.rain}%</span>`
    : `<span class="sm">buscando a previsão...</span>`;
  const n = news.length ? news.map(t => `<div class="n">${esc(t)}</div>`).join("") : `<div class="sm">buscando as notícias...</div>`;
  const age = saved.usageTs ? `uso lido às ${hour(saved.usageTs)}` : "";

  const ask = clientWeather && weatherAge > 40 * 60e3 ? `<i id="buscar" title="${esc(weatherUrl(cfg))}"></i>` : "";

  return ask + `<table class="top"><tr><td class="chef"><img src="${base}/${pose}_${frame}.png" alt=""></td>` +
    `<td class="st"><div class="clock">${hour(now)}</div><div class="date">${date}</div>` +
    `<div class="title">${title}</div><div class="sub">${esc(sub)}</div></td></tr></table>` +
    `<div class="box"><div class="h">USO DO CLAUDE <span class="r">${age}</span></div>` +
    `<table class="full"><tr>${usage(fmt, "sessão", saved.five, false)}<td class="gap"></td>${usage(fmt, "semana", saved.week, true)}</tr></table></div>` +
    `<div class="box"><div class="h">TEMPO <span class="r">${esc(cfg.cidade)}</span></div>${w}</div>` +
    `<div class="box"><div class="h">NOTÍCIAS <span class="r">${esc(cfg.fonte)}</span></div>${n}</div>`;
}

// CSS sem flex/grid e JS ES5: navegador de Kindle antigo não tem o resto.
export function renderPage(saved: Painel, cfg: Config, base: string, clientWeather = false): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Claudinho</title>
<meta name="viewport" content="width=600"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<noscript><meta http-equiv="refresh" content="60"></noscript>
<style>
*{margin:0;padding:0}body{background:#fff;color:#000;font-family:Helvetica,Arial,sans-serif;font-size:20px}
table{border-collapse:collapse}.top,.full,.bar{width:100%}.top{background:#000;color:#fff;table-layout:fixed}
.chef{width:50%;text-align:center;vertical-align:middle}.chef img{width:92%}
.st{padding:14px 14px 16px 6px;vertical-align:middle}.clock{font-size:68px;font-weight:bold;line-height:1}
.date{font-size:18px;color:#fff}.title{font-size:27px;font-weight:bold;margin-top:14px}
.sub{font-size:17px;color:#fff;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.box{margin:0 18px;padding:11px 0;border-top:3px solid #000}.top+.box{border-top:0}
.h{font-size:15px;font-weight:bold;letter-spacing:2px;margin-bottom:5px}.r{float:right;font-weight:normal;letter-spacing:0;color:#000}
.u{width:47%}.gap{width:6%}.pct{font-size:42px}.lb{font-size:19px}.sm{font-size:17px;color:#000}
.bar{margin:4px 0;table-layout:fixed}.bar td{height:18px;border:2px solid #fff}.on{background:#000}.off{background:#ccc}
.big{font-size:38px}.n{font-size:19px;line-height:1.25;padding:5px 0;border-bottom:1px solid #aaa}
</style></head><body><div id="p">${renderBody(saved, cfg, base, clientWeather)}</div><script>
(function(){var p=document.getElementById("p"),last="",fails=0;
// Tira as últimas manchetes até caber na tela, para não cortar nem criar barra de rolagem
function fit(){var n=p.querySelectorAll(".n"),i=n.length;
while(i-->1&&p.offsetHeight>window.innerHeight)n[i].parentNode.removeChild(n[i]);}
// A previsão tem cota por IP: se a do servidor acabar, o Kindle busca pelo Wi-Fi de casa e entrega a ele
var asked=0;function forecast(){var b=document.getElementById("buscar"),now=+new Date();if(!b||now-asked<600000)return;asked=now;
var x=new XMLHttpRequest();x.open("GET",b.title,true);x.onreadystatechange=function(){if(x.readyState!==4||x.status!==200)return;
var y=new XMLHttpRequest();y.open("POST","${base}/tempo",true);y.onreadystatechange=function(){if(y.readyState===4)tick();};y.send(x.responseText);};x.send(null);}
fit();window.onresize=fit;forecast();
function tick(){var x=new XMLHttpRequest();x.open("GET","${base}?parte=1&t="+(+new Date()),true);
x.onreadystatechange=function(){if(x.readyState!==4)return;
if(x.status===200){fails=0;if(x.responseText!==last){last=x.responseText;p.innerHTML=last;fit();}forecast();}
else if(++fails===3){last="";p.innerHTML='<div class="box"><b class="big">Sem conexão</b><br>Verifique o Wi-Fi.</div>';}};
x.send(null);}
setInterval(tick,30000);})();
</script></body></html>`;
}
