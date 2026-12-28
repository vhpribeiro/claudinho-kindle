/**
 * Painel do Claudinho no Cloudflare Workers.
 *   GET  /<CHAVE>          painel (a chave no endereço é o que o mantém privado)
 *   POST /<CHAVE>/tempo    previsão buscada pelo próprio Kindle, quando a daqui falha
 *   POST /evento           enviado pelo Mac, com "Authorization: Bearer <TOKEN>"
 */
import { DurableObject } from "cloudflare:workers";
import { applyEvent, fetchNfl, fetchTreino, fetchWeather, parseWeather, renderBody, renderPage, spritePng, stravaToken, type Painel, type StravaAuth } from "../claudinho-core";
import cfg from "../claudinho.config.json";

type Env = { PAINEL: DurableObjectNamespace<PainelDO>; CHAVE?: string; TOKEN?: string; METEO_URL?: string; NFL_URL?: string; STRAVA?: string };
const FRESH = 20 * 60e3, RETRY = 5 * 60e3, NFL_FRESH = 10 * 60e3, TREINO_FRESH = 30 * 60e3;

export class PainelDO extends DurableObject<Env> {
  painel: Painel = { sessions: {} };
  tried = { weather: 0, nfl: 0, treino: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { this.painel = (await ctx.storage.get<Painel>("painel")) || this.painel; });
  }

  save() { return this.ctx.storage.put("painel", this.painel); }

  async event(e: any) { applyEvent(this.painel, e); await this.save(); }

  async weather(raw: any) { this.painel.weather = parseWeather(raw); this.painel.weatherTs = Date.now(); await this.save(); }

  async refresh() {
    const now = Date.now(), jobs: Promise<void>[] = [];
    if (now - (this.painel.weatherTs || 0) > FRESH && now - this.tried.weather > RETRY) {
      this.tried.weather = now;
      jobs.push(fetchWeather(cfg, this.env.METEO_URL).then(w => { this.painel.weather = w; this.painel.weatherTs = Date.now(); }));
    }
    if (now - (this.painel.nflTs || 0) > NFL_FRESH && now - this.tried.nfl > RETRY) {
      this.tried.nfl = now;
      jobs.push(fetchNfl(this.env.NFL_URL).then(n => { this.painel.nfl = n; this.painel.nflTs = Date.now(); }));
    }
    if (this.env.STRAVA && now - (this.painel.treinoTs || 0) > TREINO_FRESH && now - this.tried.treino > RETRY) {
      this.tried.treino = now;
      jobs.push(this.treino());
    }
    if (!jobs.length) return;
    const done = await Promise.allSettled(jobs);
    for (const d of done) if (d.status === "rejected") console.error("busca falhou:", String(d.reason));
    if (done.some(d => d.status === "fulfilled")) await this.save();
  }

  /** O Strava pode trocar o refresh_token: o mais novo fica guardado aqui, o segredo STRAVA só vale na primeira vez. */
  async treino() {
    const saved = await this.ctx.storage.get<StravaAuth>("strava");
    const first: StravaAuth = JSON.parse(this.env.STRAVA!);
    const auth = await stravaToken(saved && saved.client_id === first.client_id && !this.newer(first, saved) ? saved : first);
    await this.ctx.storage.put("strava", auth);
    this.painel.treino = await fetchTreino(auth.access_token!, cfg.fuso);
    this.painel.treinoTs = Date.now();
  }

  /** Um segredo publicado depois de uma nova autorização vale mais que o guardado. */
  newer(secret: StravaAuth & { at?: number }, saved: StravaAuth & { at?: number }) { return (secret.at || 0) > (saved.at || 0); }

  async view(base: string, part: boolean): Promise<string> {
    // Na primeira vez espera os dados; depois responde na hora e atualiza por trás
    const job = this.refresh();
    if (!this.painel.nfl) await job; else this.ctx.waitUntil(job);
    return (part ? renderBody : renderPage)(this.painel, cfg, base, true);
  }
}

async function same(a: string, b: string): Promise<boolean> {
  const h = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

async function readJson(req: Request): Promise<any> {
  const text = await req.text();
  if (text.length > 20_000) throw new Error("grande demais");
  return JSON.parse(text);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const nope = () => new Response("Nada aqui.", { status: 404 });
    if (!env.CHAVE || !env.TOKEN) return new Response("Falta configurar as chaves.", { status: 503 });
    const url = new URL(req.url), [, first, second, extra] = url.pathname.split("/");
    const stub = env.PAINEL.get(env.PAINEL.idFromName("painel"));

    if (first === "evento" && req.method === "POST") {
      if (!(await same(req.headers.get("Authorization") || "", `Bearer ${env.TOKEN}`))) return nope();
      let e: any; try { e = await readJson(req); } catch { return new Response("JSON inválido", { status: 400 }); }
      await stub.event(e);
      return Response.json({ ok: true });
    }

    if (extra !== undefined || !(await same(first || "", env.CHAVE))) return nope();
    if (req.method === "POST" && second === "tempo") {
      try { await stub.weather(await readJson(req)); } catch { return new Response("previsão inválida", { status: 400 }); }
      return Response.json({ ok: true });
    }
    if (req.method !== "GET") return nope();
    if (second?.endsWith(".png")) {
      const png = spritePng(second.slice(0, -4));
      return png ? new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" } }) : nope();
    }
    if (second) return nope();
    return new Response(await stub.view(`/${env.CHAVE}`, url.searchParams.has("parte")), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" },
    });
  },
};
