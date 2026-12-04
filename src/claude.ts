import { readFileSync } from "node:fs";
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
