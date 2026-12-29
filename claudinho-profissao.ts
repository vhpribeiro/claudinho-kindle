/**
 * O Claudinho troca de profissão conforme o que o Claude está fazendo.
 * A profissão é decidida no Mac (claudinho-envio.ts), onde se vê a ferramenta e o comando;
 * para a nuvem vai só o nome da profissão, nunca o comando ou o arquivo.
 */
export type Profissao = "cozinheiro" | "dev" | "bombeiro" | "detetive" | "astronauta";

/** 4 etapas de trabalho (se revezam) + a pose de quando termina. Sprites em claudinho-sprites.json. */
export const PROFISSOES: Record<Profissao, { etapas: string[]; fim: string; fazendo: string; feito: string }> = {
  cozinheiro: { etapas: ["sopa", "cebola", "frigideira", "tempero"], fim: "prato", fazendo: "Cozinhando...", feito: "Prato pronto!" },
  dev: { etapas: ["dev_ideia", "dev", "dev_teste", "dev_commit"], fim: "dev_deploy", fazendo: "Codando...", feito: "Código pronto!" },
  bombeiro: { etapas: ["bombeiro_alarme", "bombeiro", "bombeiro_extintor", "bombeiro_fumaca"], fim: "bombeiro_salvo", fazendo: "Apagando incêndio...", feito: "Incêndio apagado!" },
  detetive: { etapas: ["detetive", "detetive_anotando", "detetive_quadro", "detetive_rede"], fim: "detetive_preso", fazendo: "Investigando...", feito: "Caso resolvido!" },
  astronauta: { etapas: ["astronauta_foguete", "astronauta", "astronauta_pedra", "astronauta_corda"], fim: "astronauta_terra", fazendo: "Em missão...", feito: "Missão cumprida!" },
};

export const ehProfissao = (p: unknown): p is Profissao => typeof p === "string" && Object.hasOwn(PROFISSOES, p);

const LER = /^(Read|Grep|Glob|LS|WebSearch|WebFetch|NotebookRead|ToolSearch)$/;
const ESCREVER = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
const DEPLOY = /\b(git\s+push|deploy|wrangler|vercel|netlify|flyctl|fly\s+deploy|publish|gh\s+release|gh\s+pr\s+create|docker\s+push)\b/i;
const TESTE = /\b(test|tests|jest|vitest|pytest|mocha|playwright|tsc|lint|eslint|ruff|mypy|typecheck|build|cargo\s+(test|build|check)|go\s+(test|build|vet)|make|hyperframes\s+check)\b/i;
const OLHAR = /^\s*(cat|ls|grep|rg|find|head|tail|less|wc|tree|git\s+(log|diff|status|show|blame))\b/;

/** Profissão para uma ferramenta do Claude Code (PreToolUse). */
export function profissaoDe(tool: unknown, input: any): Profissao {
  const t = String(tool || "");
  if (LER.test(t)) return "detetive";
  if (ESCREVER.test(t)) return "dev";
  if (t === "Bash") {
    const cmd = String(input?.command || "");
    if (DEPLOY.test(cmd)) return "astronauta";
    if (TESTE.test(cmd)) return "bombeiro";
    if (OLHAR.test(cmd)) return "detetive";
    return "cozinheiro";
  }
  if (t.startsWith("mcp__")) {
    const acao = t.split("__").pop() || "";
    if (/publish|deploy|release/i.test(acao)) return "astronauta";
    if (/search|fetch|read|list|get|query|find/i.test(acao)) return "detetive";
  }
  return "cozinheiro";
}

/** Uma ferramenta que voltou com erro (PostToolUse) chama o bombeiro. */
export function deuErro(resp: any): boolean {
  if (!resp || typeof resp !== "object") return false;
  return resp.is_error === true || resp.isError === true || Number(resp.exitCode ?? resp.exit_code ?? 0) > 0;
}
