// Envia eventos e uso para o painel local (server.ts) e para o da nuvem, se houver.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";
import { deuErro, profissaoDe, type Profissao } from "../claudinho-profissao";

export const DATA = join(import.meta.dir, "..", ".data");
export const readJson = (file: string): any => { try { return JSON.parse(readFileSync(join(DATA, file), "utf-8")); } catch { return {}; } };
export const writeJson = (file: string, v: any) => { mkdirSync(DATA, { recursive: true }); writeFileSync(join(DATA, file), JSON.stringify(v)); };

const post = (url: string, body: any, ms: number, headers = {}) =>
  fetch(url, { method: "POST", body: JSON.stringify(body), headers, signal: AbortSignal.timeout(ms) });
const toLocal = (body: any) => post("http://127.0.0.1:3456/claudinho", body, 800);

/** Só envia à nuvem quando o conteúdo muda ou a cada 5 min. */
async function toCloud(mark: string, content: string, body: any) {
  if (!existsSync(join(DATA, "nuvem.json"))) return;
  const { url, token } = readJson("nuvem.json"), last = readJson(mark);
  if (last.content === content && Date.now() - last.ts < 5 * 60e3) return;
  const r = await post(`${url}/evento`, body, 3000, { Authorization: `Bearer ${token}` });
  if (!r.ok) throw new Error(`nuvem respondeu ${r.status}`);
  writeJson(mark, { content, ts: Date.now() });
}

export async function sendUsage(limits: any) {
  const win = (w: any) => typeof w?.used_percentage === "number" ? { used_percentage: w.used_percentage, resets_at: w.resets_at } : undefined;
  const five_hour = win(limits?.five_hour), seven_day = win(limits?.seven_day);
  if (!five_hour && !seven_day) return;
  writeJson("uso-lido.json", { ts: Date.now() });
  const body = { rate_limits: { five_hour, seven_day } };
  return Promise.allSettled([toLocal(body), toCloud("enviado-uso.json", JSON.stringify(body), body)]);
}

const STATE: Record<string, string> = { UserPromptSubmit: "working", PreToolUse: "working", PostToolUse: "working",
  Notification: "waiting", Stop: "done", SessionEnd: "end" };

export async function sendEvent(d: any) {
  const state = STATE[d.hook_event_name];
  if (!state) return;
  const inp = d.tool_input;
  // Profissão do Claudinho: decidida aqui, onde se vê a ferramenta e o comando
  const profissao: Profissao | undefined = d.hook_event_name === "PreToolUse" ? profissaoDe(d.tool_name, inp)
    : d.hook_event_name === "PostToolUse" && deuErro(d.tool_response) ? "bombeiro" : undefined;
  const local = { hook_event_name: d.hook_event_name, session_id: d.session_id, tool_name: d.tool_name, profissao,
    tool_input: inp && { file_path: inp.file_path, notebook_path: inp.notebook_path, description: inp.description, pattern: inp.pattern, query: inp.query } };
  // Para a nuvem vai só o estado e a profissão: nada de arquivo, comando ou projeto
  const session_id = createHash("sha256").update(String(d.session_id)).digest("hex").slice(0, 12);
  const cloud = { hook_event_name: state === "working" ? "UserPromptSubmit" : d.hook_event_name, session_id, profissao };
  return Promise.allSettled([toLocal(local), toCloud("enviado-sessao.json", `${session_id} ${state} ${profissao || ""}`, cloud)]);
}
