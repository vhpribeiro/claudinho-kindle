/**
 * Miolo do painel do Claudinho: estado, busca de tempo/NFL/treino e desenho.
 * Não toca em disco nem em servidor, para rodar igual no Mac (claudinho.ts) e na nuvem (nuvem/worker.ts).
 * Sprites de github.com/guithepc/kindle-claude (MIT, ver claudinho-LICENSE.txt).
 */
import { deflateSync, crc32 } from "node:zlib";
import { Buffer } from "node:buffer";
import spriteData from "./claudinho-sprites.json";
import { PROFISSOES, ehProfissao, profissaoDe, type Profissao } from "./claudinho-profissao";

const sprites = spriteData as Record<string, string[]>;

export type Config = { cidade: string; latitude: number; longitude: number; fuso: string };
type Session = { status: "working" | "waiting" | "done"; tool: string; desc: string; ts: number; prof?: Profissao; profTs?: number };
type Window = { pct: number; resets: number };
export type Weather = { now: number; code: number; min: number; max: number; rain: number };
export type Game = { a: string; h: string; as: number | null; hs: number | null; state: "pre" | "in" | "post"; ot: boolean; start: number; period: number };
export type Nfl = { label: string; games: Game[] };
export type Treino = { hoje: boolean; ultimo?: { esporte: string; dia: string; min: number; km: number }; semanas: number[] };
export type Painel = {
  sessions: Record<string, Session>; five?: Window; week?: Window; usageTs?: number;
  weather?: Weather; weatherTs?: number; nfl?: Nfl; nflTs?: number; treino?: Treino; treinoTs?: number;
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
  // Profissão: vem pronta do Mac; num evento antigo, sem ela, sai do nome da ferramenta
  const veio = ehProfissao(e.profissao) ? e.profissao : e.hook_event_name === "PreToolUse" ? profissaoDe(e.tool_name, e.tool_input) : undefined;
  const keep = { prof: prev?.prof, profTs: prev?.profTs };
  // Troca no máximo a cada minuto, para o Kindle (que atualiza de minuto em minuto) não pular de uma para outra;
  // erro e deploy entram na hora.
  if (veio && veio !== prev?.prof && (!prev?.profTs || now - prev.profTs > 60e3 || veio === "bombeiro" || veio === "astronauta"))
    Object.assign(keep, { prof: veio, profTs: now });
  switch (e.hook_event_name) {
    case "PreToolUse": {
      const name = String(e.tool_name || "?").replace(/^mcp__(.+?)__.*/, "mcp:$1");
      saved.sessions[id] = { status: "working", tool: name, desc: describe(e.tool_input), ts: now, ...keep };
      break;
    }
    case "PostToolUse":
    case "UserPromptSubmit":
      saved.sessions[id] = { status: "working", tool: prev?.tool || "", desc: prev?.desc || "", ts: now, ...keep };
      break;
    case "Notification": saved.sessions[id] = { status: "waiting", tool: "", desc: "", ts: now, ...keep }; break;
    case "Stop": saved.sessions[id] = { status: "done", tool: "", desc: "", ts: now, ...keep }; break;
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

// --------------------------------------------------------------- tempo
// A ESPN recusa a identificação padrão do Bun, então o painel se apresenta pelo nome
const get = async (url: string) => {
  const r = await fetch(url, { headers: { "User-Agent": "claudinho-kindle" }, signal: AbortSignal.timeout(15000) });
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

// ------------------------------------------------------------------- NFL
export const NFL_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard";

/** Placar da rodada atual (ou da última) da NFL, pelo endereço público da ESPN. */
export async function fetchNfl(url = NFL_URL): Promise<Nfl> {
  const d: any = await (await get(url)).json();
  const type = d?.season?.type, n = d?.week?.number;
  const label = type === 3 ? "PLAYOFFS" : type === 1 ? `PRÉ-TEMPORADA ${n ?? ""}`.trim() : `RODADA ${n ?? "?"}`;
  const games: Game[] = (d?.events || []).map((e: any) => {
    const c = e?.competitions?.[0], st = c?.status?.type || {};
    const team = (side: string) => c?.competitors?.find((x: any) => x.homeAway === side) || {};
    const home = team("home"), away = team("away");
    const state: Game["state"] = st.state === "post" ? "post" : st.state === "in" ? "in" : "pre";
    const score = (t: any) => state === "pre" || t.score == null ? null : Number(t.score);
    return { a: String(away.team?.abbreviation || "?"), h: String(home.team?.abbreviation || "?"),
      as: score(away), hs: score(home), state, ot: /OT/.test(st.shortDetail || ""),
      start: Date.parse(e.date) || 0, period: Number(c?.status?.period) || 0 };
  }).sort((x: Game, y: Game) => x.start - y.start);
  if (!games.length) throw new Error("ESPN sem jogos");
  return { label, games: games.slice(0, 16) };
}

// ---------------------------------------------------------------- Strava
export type StravaAuth = { client_id: string; client_secret: string; refresh_token: string; access_token?: string; expires_at?: number };

/** Garante um token de acesso válido; devolve as credenciais atualizadas (o Strava pode trocar o refresh_token). */
export async function stravaToken(auth: StravaAuth): Promise<StravaAuth> {
  if (auth.access_token && (auth.expires_at || 0) * 1000 > Date.now() + 5 * 60e3) return auth;
  const r = await fetch("https://www.strava.com/oauth/token", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ client_id: auth.client_id, client_secret: auth.client_secret, grant_type: "refresh_token", refresh_token: auth.refresh_token }),
  });
  if (!r.ok) throw new Error(`Strava recusou o token (HTTP ${r.status}); rode bun scripts/claudinho-strava.ts de novo`);
  const t: any = await r.json();
  return { ...auth, access_token: t.access_token, refresh_token: t.refresh_token || auth.refresh_token, expires_at: t.expires_at };
}

const ESPORTE: Record<string, string> = { WeightTraining: "musculação", Run: "corrida", TrailRun: "corrida", Walk: "caminhada",
  Ride: "pedalada", VirtualRide: "pedalada", Swim: "natação", Hike: "trilha", Yoga: "yoga", Workout: "treino", Crossfit: "crossfit" };
const dayNum = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 864e5;
const todayIn = (fuso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: fuso }).format(Date.now()); // AAAA-MM-DD

/** Resume as atividades das últimas 12 semanas: treinou hoje, o último treino e treinos por semana. */
export function summarizeTreino(acts: any[], fuso: string): Treino {
  const today = dayNum(todayIn(fuso)), monday = today - ((today + 3) % 7); // 1/1/1970 foi quinta
  const semanas = Array(12).fill(0);
  let ultimo: any = null;
  for (const a of acts) {
    const ymd = String(a?.start_date_local || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue;
    const day = dayNum(ymd), w = 11 - Math.floor((monday - day + 6) / 7);
    if (w >= 0 && w < 12) semanas[w]++;
    if (!ultimo || String(a.start_date_local) > String(ultimo.start_date_local)) ultimo = a;
  }
  if (!ultimo) return { hoje: false, semanas };
  const dia = String(ultimo.start_date_local).slice(0, 10);
  return { hoje: dayNum(dia) === today, semanas, ultimo: { esporte: ESPORTE[ultimo.sport_type || ultimo.type] || "treino", dia,
    min: Math.round((ultimo.moving_time || 0) / 60), km: Math.round((ultimo.distance || 0) / 100) / 10 } };
}

export async function fetchTreino(accessToken: string, fuso: string): Promise<Treino> {
  const after = Math.floor(Date.now() / 1000) - 13 * 7 * 86400;
  const r = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${after}&per_page=100`, {
    headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Strava HTTP ${r.status}`);
  return summarizeTreino(await r.json() as any[], fuso);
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
/** "claro-<nome>" desenha em preto sobre branco, para as caixas brancas. */
export function spritePng(name: string): Uint8Array | null {
  const light = name.startsWith("claro-");
  if (light) name = name.slice(6);
  const grid = Object.hasOwn(sprites, name) ? sprites[name] : null;
  if (!grid) return null;
  const S = 8, w = grid[0].length * S, h = grid.length * S;
  const raw = Buffer.alloc((w + 1) * h); // 1 byte de filtro por linha + cinza de 8 bits, fundo preto
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = grid[(y / S) | 0][(x / S) | 0];
    const v = c === "#" ? 255 : c === "+" ? 136 : 0;
    raw[y * (w + 1) + 1 + x] = light ? 255 - v : v;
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

function treinoBox(t: Treino | undefined, cfg: Config, base: string, frame: number): string {
  const today = dayNum(todayIn(cfg.fuso));
  const diaFmt = (ymd: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" })
    .format(Date.parse(ymd + "T12:00:00Z")).replace(/[.,]/g, "");
  let title = "Treino", line = "conecte o Strava: veja o README";
  const u = t?.ultimo;
  if (u) {
    const extra = [u.min ? `${u.min} min` : "", u.km && u.esporte !== "musculação" ? `${String(u.km).replace(".", ",")} km` : ""].filter(Boolean).join(" · ");
    const dias = today - dayNum(u.dia);
    title = t!.hoje ? "Treinou hoje!" : dias === 1 ? "Treinou ontem" : `${dias} dias sem treinar`;
    line = (t!.hoje ? `hoje: ${u.esporte}` : `último: ${u.esporte} · ${diaFmt(u.dia)}`) + (extra ? ` · ${extra}` : "");
  } else if (t) { title = "Nenhum treino recente"; line = "nada no Strava nas últimas 12 semanas"; }
  const bars = (t?.semanas || []).map(n => `<td><div style="height:${n ? Math.min(n, 4) * 6 : 2}px"></div></td>`).join("");
  const pose = t?.hoje ? "levantando" : "enferrujado";
  return `<div class="box"><table class="full"><tr><td class="ti"><img src="${base}/claro-${pose}_${frame}.png" alt=""></td>` +
    `<td><div class="h">TREINO <span class="r">Strava</span></div><div class="t2">${esc(title)}</div><div class="sm">${esc(line)}</div>` +
    (bars ? `<table class="wk"><tr>${bars}</tr></table><div class="xs"><span class="r">esta semana</span>treinos por semana</div>` : "") +
    `</td></tr></table></div>`;
}

function nflBox(nfl: Nfl | undefined, fmt: Fmt): string {
  if (!nfl) return `<div class="box"><div class="h">NFL</div><div class="sm">buscando os jogos...</div></div>`;
  const g = nfl.games, half = Math.ceil(g.length / 2), now = Date.now();
  const sameDay = (t: number) => fmt(t, { day: "2-digit", month: "2-digit" }) === fmt(now, { day: "2-digit", month: "2-digit" });
  const cell = (x?: Game) => {
    if (!x) return `<td class="gl"></td><td class="gm"></td><td class="gr"></td>`;
    const aw = x.state === "post" && x.as! > x.hs! ? " w" : "", hw = x.state === "post" && x.hs! > x.as! ? " w" : "";
    const mid = x.state === "post" ? (x.ot ? "prorr." : "×") : x.state === "in" ? `${x.period}º Q`
      : (sameDay(x.start) ? "hoje" : fmt(x.start, { weekday: "short" })) + " " + hourOf(fmt, x.start);
    const sc = (v: number | null) => v === null ? "" : String(v);
    return `<td class="gl${aw}">${esc(x.a)} ${sc(x.as)}</td><td class="gm">${mid}</td><td class="gr${hw}">${sc(x.hs)} ${esc(x.h)}</td>`;
  };
  let rows = "";
  for (let i = 0; i < half; i++) rows += `<tr class="nr">${cell(g[i])}<td class="ng"></td>${cell(g[i + half])}</tr>`;
  const live = g.some(x => x.state === "in"), done = g.filter(x => x.state === "post").length;
  return `<div class="box"><div class="h">NFL · ${esc(nfl.label)} <span class="r">${live ? "ao vivo" : `${done} de ${g.length} jogos`}</span></div>` +
    `<table class="nfl"><colgroup><col width="17%"><col width="14%"><col width="17%"><col width="4%"><col width="17%"><col width="14%"><col width="17%"></colgroup>${rows}</table></div>`;
}

/** base = caminho do painel; clientWeather = pede ao navegador do Kindle a previsão, se a do servidor estiver velha. */
export function renderBody(saved: Painel, cfg: Config, base: string, clientWeather = false): string {
  const fmt = clockFor(cfg.fuso), hour = (t: number) => hourOf(fmt, t);
  const now = Date.now(), s = current(saved);
  const weatherAge = now - (saved.weatherTs || 0);
  const weather = weatherAge < 3 * 3600e3 ? saved.weather : undefined;
  let pose = "descansando", title = "Descansando", sub = "nada no fogo";
  const prof = PROFISSOES[s?.prof || "cozinheiro"];
  if (s?.status === "working") {
    pose = prof.etapas[Math.floor(now / 60e3) % prof.etapas.length];
    title = prof.fazendo; sub = [s.tool, s.desc].filter(Boolean).join(" · ") || "mão na massa";
  } else if (s?.status === "waiting") { pose = "esperando"; title = "Esperando você"; sub = "tem pedido na bancada"; }
  else if (s?.status === "done") { pose = prof.fim; title = prof.feito; sub = `terminou às ${hour(s.ts)}`; }
  const frame = Math.floor(now / 30e3) % 2 + 1;
  const date = fmt(now, { weekday: "short", day: "2-digit", month: "2-digit" }).replace(",", "");
  const temp = weather ? ` <span class="temp">${weather.now}°</span>` : "";
  const day = weather ? `${date} · ${sky(weather.code)}` : date;
  const age = saved.usageTs ? `uso lido às ${hour(saved.usageTs)}` : "";

  const ask = clientWeather && weatherAge > 40 * 60e3 ? `<i id="buscar" title="${esc(weatherUrl(cfg))}"></i>` : "";

  return ask + `<table class="top"><tr><td class="chef"><img src="${base}/${pose}_${frame}.png" alt=""></td>` +
    `<td class="st"><div class="clock">${hour(now)}${temp}</div><div class="date">${esc(day)}</div>` +
    `<div class="title">${title}</div><div class="sub">${esc(sub)}</div></td></tr></table>` +
    `<div class="box"><div class="h">USO DO CLAUDE <span class="r">${age}</span></div>` +
    `<table class="full"><tr>${usage(fmt, "sessão", saved.five, false)}<td class="gap"></td>${usage(fmt, "semana", saved.week, true)}</tr></table></div>` +
    treinoBox(saved.treino, cfg, base, frame) + nflBox(saved.nfl, fmt);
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
.date{font-size:18px;color:#fff;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.temp{font-size:36px}.title{font-size:27px;font-weight:bold;margin-top:14px}
.sub{font-size:17px;color:#fff;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.box{margin:0 18px;padding:9px 0;border-top:3px solid #000}.top+.box{border-top:0}
.h{font-size:15px;font-weight:bold;letter-spacing:2px;margin-bottom:5px}.r{float:right;font-weight:normal;letter-spacing:0;color:#000}
.u{width:47%}.gap{width:6%}.pct{font-size:42px}.lb{font-size:19px}.sm{font-size:17px;color:#000}
.bar{margin:4px 0;table-layout:fixed}.bar td{height:18px;border:2px solid #fff}.on{background:#000}.off{background:#ccc}
.big{font-size:38px}.ti{width:124px;vertical-align:middle}.ti img{width:108px}.t2{font-size:26px;font-weight:bold}
.wk{width:100%;table-layout:fixed;margin-top:6px}.wk td{height:24px;vertical-align:bottom;padding:0 2px}.wk div{background:#000}.xs{font-size:13px}
.nfl{width:100%;table-layout:fixed;margin-top:4px}.nfl td{font-size:18px;line-height:24px;border-bottom:1px solid #aaa;white-space:nowrap;overflow:hidden}
.nfl .gm{font-size:13px;text-align:center}.nfl .gr{text-align:right}.nfl .w{font-weight:bold}.nfl .ng{border-bottom:0}
</style></head><body><div id="p">${renderBody(saved, cfg, base, clientWeather)}</div><script>
(function(){var p=document.getElementById("p"),last="",fails=0;
// Tira as últimas linhas de jogos até caber na tela, para não cortar nem criar barra de rolagem
function fit(){var n=p.querySelectorAll(".nr"),i=n.length;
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
