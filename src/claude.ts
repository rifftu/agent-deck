import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { JOBS_DIR } from "./paths";
import type { Agent } from "./types";

export const claudeBin = (): string => Bun.which("claude") ?? "claude";

async function run(cmd: string[], cwd?: string): Promise<string> {
  const proc = Bun.spawn(cmd, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`${cmd.slice(0, 2).join(" ")} exited ${code}: ${(err || out).trim()}`);
  return out;
}

export async function listAgents(bin: string): Promise<Agent[]> {
  return JSON.parse(await run([bin, "agents", "--json", "--all"])) as Agent[];
}

// A fork's parent never changes, so cache every lookup (including misses).
const forkParentCache = new Map<string, string | undefined>();

/**
 * The parent session ID Claude Code records for a fork, or undefined.
 * Reads only `forkParentSessionId` from the job's state.json (an internal file).
 */
export function forkParentOf(agent: Agent): string | undefined {
  if (forkParentCache.has(agent.id)) return forkParentCache.get(agent.id);
  let parent: string | undefined;
  try {
    const state = JSON.parse(readFileSync(join(JOBS_DIR, agent.id, "state.json"), "utf8"));
    if (typeof state.forkParentSessionId === "string") parent = state.forkParentSessionId;
  } catch {
    // No job folder (e.g. interactive session) or unreadable: fall back to name matching.
  }
  forkParentCache.set(agent.id, parent);
  return parent;
}

/** Start a background agent with no first prompt. Returns its short id. */
export async function newAgent(bin: string, args: string[], cwd: string, name?: string): Promise<string> {
  const cmd = [bin, "--bg", ...args, ...(name ? ["-n", name] : [])];
  const out = await run(cmd, cwd);
  const id = out.match(/backgrounded · ([0-9a-f]{6,}) ·/)?.[1];
  if (!id) throw new Error(`could not read the new agent id from: ${out.split("\n")[0]}`);
  return id;
}

export type ModelInfo = { model?: string; effort?: string };

type JobState = { linkScanPath?: string; respawnFlags?: string[] };
function readJobState(id: string): JobState {
  try {
    return JSON.parse(readFileSync(join(JOBS_DIR, id, "state.json"), "utf8")) as JobState;
  } catch {
    return {};
  }
}

const flag = (flags: string[] | undefined, name: string) => {
  const i = flags?.indexOf(name) ?? -1;
  return i >= 0 ? flags![i + 1] : undefined;
};

const TAIL_BYTES = 2 * 1024 * 1024;
const modelCache = new Map<string, { size: number; mtimeMs: number; info: ModelInfo }>();

/**
 * The model and effort of an agent's latest main-thread model call, read from
 * the tail of its transcript (an internal format), falling back to the flags
 * it was launched with. Cached until the transcript changes.
 */
export function modelInfoOf(agent: Agent): ModelInfo {
  const job = readJobState(agent.id);
  const fallback: ModelInfo = { model: flag(job.respawnFlags, "--model"), effort: flag(job.respawnFlags, "--effort") };
  const path = job.linkScanPath;
  if (!path) return fallback;
  let st;
  try {
    st = statSync(path);
  } catch {
    return fallback;
  }
  const hit = modelCache.get(agent.id);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.info;

  let info: ModelInfo = fallback;
  const fd = openSync(path, "r");
  try {
    const len = Math.min(st.size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, st.size - len);
    const lines = buf.toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.includes('"type":"api-request"') || !line.includes('"querySource":"repl_main_thread')) continue;
      try {
        const r = JSON.parse(line);
        info = {
          model: r.params?.model ?? fallback.model,
          effort: r.params?.output_config?.effort ?? fallback.effort,
        };
        break;
      } catch {
        // first line of the tail can be cut mid-record
      }
    }
  } finally {
    closeSync(fd);
  }
  modelCache.set(agent.id, { size: st.size, mtimeMs: st.mtimeMs, info });
  return info;
}

const MODEL_LETTER: [string, string][] = [
  ["fable", "F"],
  ["opus", "O"],
  ["sonnet", "S"],
  ["haiku", "H"],
];
const EFFORT_CODE: Record<string, string> = { low: "L", medium: "M", high: "H", xhigh: "xH", max: "Mx", ultra: "U" };

/** e.g. "[O-M]" for Opus at medium effort, "?" for a missing half, "" if both are unknown (e.g. a new agent). */
export function modelTag({ model, effort }: ModelInfo): string {
  if (!model && !effort) return "";
  const m = MODEL_LETTER.find(([k]) => model?.toLowerCase().includes(k))?.[1] ?? "?";
  const e = (effort && EFFORT_CODE[effort.toLowerCase()]) ?? "?";
  return `[${m}-${e}]`;
}

/** `claude stop`: ends the agent's process; its conversation is kept. */
export async function stopAgent(bin: string, id: string): Promise<string> {
  return (await run([bin, "stop", id])).trim().split("\n")[0] || `stopped ${id}`;
}

/**
 * `claude rm`: takes the agent off the list and deletes its worktree if that's
 * safe. The conversation is kept (`claude --resume` still lists it). Never
 * passes the force flags, so unpushed work makes it refuse.
 */
export async function removeAgent(bin: string, id: string): Promise<string> {
  return (await run([bin, "rm", id])).trim().split("\n")[0] || `removed ${id}`;
}
