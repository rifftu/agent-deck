import { fileURLToPath } from "node:url";
import * as ghostty from "./ghostty";
import { paneRequest } from "./pane";
import { loadState, saveState, type Config } from "./store";

const CLI = fileURLToPath(new URL("./cli.tsx", import.meta.url));
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export type DeckContext = { claude: string; config: Config; managerTerminalId?: string };

async function paneAlive(): Promise<boolean> {
  try {
    return (await paneRequest({ ping: true })).startsWith("ok");
  } catch {
    return false;
  }
}

/** The Ghostty terminal id of the Claude pane, creating the split if needed. */
export async function ensurePane(ctx: DeckContext): Promise<string> {
  const saved = loadState().paneTerminalId;
  if (saved && (await ghostty.terminalExists(saved)) && (await paneAlive())) return saved;

  let from = ctx.managerTerminalId;
  if (!from || !(await ghostty.terminalExists(from))) from = await ghostty.focusedTerminalId();
  const command = [process.execPath, CLI, "pane", "--claude", ctx.claude].map(sh).join(" ");
  const id = await ghostty.split(from, ctx.config.splitDirection, command, process.cwd());
  saveState({ paneTerminalId: id });

  for (let i = 0; i < 50; i++) {
    if (await paneAlive()) return id;
    await Bun.sleep(100);
  }
  throw new Error("the Claude split did not start agent-deck pane");
}

/** Show agent `id` in the Claude pane. Focus moves to the pane only if asked. */
export async function switchTo(ctx: DeckContext, id: string, focusPane: boolean) {
  const pane = await ensurePane(ctx);
  const reply = await paneRequest({ attach: id });
  if (!reply.startsWith("ok")) throw new Error(`pane refused: ${reply}`);
  if (focusPane) await ghostty.focus(pane);
  else if (ctx.managerTerminalId) await ghostty.focus(ctx.managerTerminalId);
}
