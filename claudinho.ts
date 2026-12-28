/**
 * Painel do Claudinho: mascote + uso do Claude + tempo + notícias.
 * Tudo é desenhado no servidor; o Kindle só recebe HTML simples e PNG.
 * Sprites de github.com/guithepc/kindle-claude (MIT, ver claudinho-LICENSE.txt).
 */
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { deflateSync, crc32 } from "zlib";

const DIR = import.meta.dir;
const STATE_FILE = join(DIR, ".data", "claudinho.json");
const cfg = JSON.parse(readFileSync(join(DIR, "claudinho.config.json"), "utf-8"));
const sprites: Record<string, string[]> = JSON.parse(readFileSync(join(DIR, "claudinho-sprites.json"), "utf-8"));
// Trocáveis por variável de ambiente para testar sem internet
const GEO = process.env.CLAUDINHO_GEO_URL || "https://geocoding-api.open-meteo.com/v1/search";
const METEO = process.env.CLAUDINHO_METEO_URL || "https://api.open-meteo.com/v1/forecast";
const RSS = process.env.CLAUDINHO_RSS_URL || cfg.rss;

// ---------------------------------------------------------------- estado
type Session = { status: "working" | "waiting" | "done"; tool: string; desc: string; ts: number };
type Window = { pct: number; resets: number };
let saved: { sessions: Record<string, Session>; five?: Window; week?: Window; usageTs?: number } = { sessions: {} };
try { saved = JSON.parse(readFileSync(STATE_FILE, "utf-8")); } catch {}

function save() {
  try {
    mkdirSync(join(DIR, ".data"), { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(saved));
  } catch (e) { console.error("claudinho: não salvou o estado:", e); }
}

function describe(inp: any): string {
  const file = inp?.file_path || inp?.notebook_path;
  if (file) return String(file).split(/[\\/]/).pop()!;
  return String(inp?.description || inp?.pattern || inp?.query || "").split("\n")[0].slice(0, 60);
}

export function claudinhoEvent(e: any) {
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
  save();
}

/** Sessão mais urgente: esperando você > cozinhando > terminou. Parado há 30 min = descansando. */
function current(): Session | null {
  const rank = { waiting: 0, working: 1, done: 2 };
  return Object.values(saved.sessions)
    .filter(s => Date.now() - s.ts < 30 * 60e3)
    .sort((a, b) => rank[a.status] - rank[b.status] || b.ts - a.ts)[0] || null;
}

// ------------------------------------------------------- tempo e notícias
type Weather = { now: number; code: number; min: number; max: number; rain: number };
let weather: Weather | null = null, news: string[] = [];
let place: { latitude: number; longitude: number } | null = null;

const get = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
};

async function loadWeather() {
  if (!place) {
    const g: any = await (await get(`${GEO}?name=${encodeURIComponent(cfg.cidade)}&count=1&language=pt`)).json();
    if (!g.results?.length) throw new Error(`cidade não encontrada: ${cfg.cidade}`);
    place = g.results[0];
  }
  const d: any = await (await get(`${METEO}?latitude=${place!.latitude}&longitude=${place!.longitude}` +
    `&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&forecast_days=1&timezone=${encodeURIComponent(cfg.fuso)}`)).json();
  weather = {
    now: Math.round(d.current.temperature_2m), code: d.current.weather_code,
    min: Math.round(d.daily.temperature_2m_min[0]), max: Math.round(d.daily.temperature_2m_max[0]),
    rain: d.daily.precipitation_probability_max[0] ?? 0,
  };
}

function decode(s: string): string {
  const named: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", amp: "&" };
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&(lt|gt|quot|apos|nbsp|amp);/g, (_, n) => named[n]).trim();
}

async function loadNews() {
  const xml = await (await get(RSS)).text();
  const titles = [...xml.matchAll(/<item[\s>][\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/g)].map(m => decode(m[1])).filter(Boolean);
  if (!titles.length) throw new Error("RSS sem manchetes");
  news = titles.slice(0, 6);
}

function every(minutes: number, name: string, fn: () => Promise<void>) {
  const run = () => fn().then(
    () => setTimeout(run, minutes * 60e3),
    e => { console.error(`claudinho: ${name} falhou (tento de novo em 2 min): ${e.message}`); setTimeout(run, 120e3); });
  run();
}
every(20, "tempo", loadWeather);
every(20, "notícias", loadNews);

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
export function claudinhoSprite(name: string): Uint8Array | null {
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
const fmt = (t: number, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: cfg.fuso, ...o }).format(t).replace(/\./g, "");
const hour = (t: number) => fmt(t, { hour: "2-digit", minute: "2-digit" });

function usage(label: string, w: Window | undefined, weekly: boolean): string {
  const now = Date.now();
  const expired = !!w && w.resets > 0 && w.resets < now; // janela virou: o número antigo não vale mais
  const pct = !w ? null : expired ? 0 : Math.round(w.pct);
  const note = !w ? "sem dados ainda" : expired ? "janela zerou" : !w.resets ? ""
    : weekly ? `zera ${fmt(w.resets, { weekday: "short" })} ${hour(w.resets)}` : `zera às ${hour(w.resets)}`;
  const on = pct === null ? 0 : Math.min(20, Math.ceil(pct / 5));
  let cells = "";
  for (let i = 0; i < 20; i++) cells += `<td class="${i < on ? "on" : "off"}"></td>`;
  return `<td class="u"><b class="pct">${pct === null ? "--" : pct + "%"}</b> <span class="lb">${label}</span>` +
    `<table class="bar"><tr>${cells}</tr></table><div class="sm">${note}</div></td>`;
}

export function claudinhoBody(): string {
  const now = Date.now(), s = current();
  let pose = "descansando", title = "Descansando", sub = "nada no fogo";
  if (s?.status === "working") {
    pose = ["sopa", "cebola", "frigideira", "tempero"][Math.floor(now / 120e3) % 4];
    title = "Cozinhando..."; sub = [s.tool, s.desc].filter(Boolean).join(" · ") || "pensando";
  } else if (s?.status === "waiting") { pose = "esperando"; title = "Esperando você"; sub = "tem pedido na bancada"; }
  else if (s?.status === "done") { pose = "prato"; title = "Prato pronto!"; sub = `terminou às ${hour(s.ts)}`; }
  const frame = Math.floor(now / 30e3) % 2 + 1;
  const date = fmt(now, { weekday: "short", day: "2-digit", month: "2-digit" }).replace(",", "");

  const w = weather
    ? `<b class="big">${weather.now}°</b> ${sky(weather.code)} <span class="sm">&nbsp; ${weather.min}° a ${weather.max}° · chuva ${weather.rain}%</span>`
    : `<span class="sm">buscando a previsão...</span>`;
  const n = news.length ? news.map(t => `<div class="n">${esc(t)}</div>`).join("") : `<div class="sm">buscando as notícias...</div>`;
  const age = saved.usageTs ? `uso lido às ${hour(saved.usageTs)}` : "";

  return `<table class="top"><tr><td class="chef"><img src="/claudinho/${pose}_${frame}.png" alt=""></td>` +
    `<td class="st"><div class="clock">${hour(now)}</div><div class="date">${date}</div>` +
    `<div class="title">${title}</div><div class="sub">${esc(sub)}</div></td></tr></table>` +
    `<div class="box"><div class="h">USO DO CLAUDE <span class="r">${age}</span></div>` +
    `<table class="full"><tr>${usage("sessão", saved.five, false)}<td class="gap"></td>${usage("semana", saved.week, true)}</tr></table></div>` +
    `<div class="box"><div class="h">TEMPO <span class="r">${esc(cfg.cidade)}</span></div>${w}</div>` +
    `<div class="box"><div class="h">NOTÍCIAS <span class="r">${esc(cfg.fonte)}</span></div>${n}</div>`;
}

// CSS sem flex/grid e JS ES5: navegador de Kindle antigo não tem o resto.
export function claudinhoPage(): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Claudinho</title>
<meta name="viewport" content="width=600">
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
</style></head><body><div id="p">${claudinhoBody()}</div><script>
(function(){var p=document.getElementById("p"),last="",fails=0;
// Tira as últimas manchetes até caber na tela, para não cortar nem criar barra de rolagem
function fit(){var n=p.querySelectorAll(".n"),i=n.length;
while(i-->1&&p.offsetHeight>window.innerHeight)n[i].parentNode.removeChild(n[i]);}
fit();window.onresize=fit;
function tick(){var x=new XMLHttpRequest();x.open("GET","/claudinho?parte=1&t="+(+new Date()),true);
x.onreadystatechange=function(){if(x.readyState!==4)return;
if(x.status===200){fails=0;if(x.responseText!==last){last=x.responseText;p.innerHTML=last;fit();}}
else if(++fails===3){last="";p.innerHTML='<div class="box"><b class="big">Sem conexão</b><br>O computador dormiu ou saiu do Wi-Fi.</div>';}};
x.send(null);}
setInterval(tick,30000);})();
</script></body></html>`;
}
