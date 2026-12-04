import { homedir } from "node:os";
import { join } from "node:path";

export const CONFIG_DIR = process.env.AGENT_DECK_HOME ?? join(homedir(), ".config", "agent-deck");
export const JOBS_DIR = join(homedir(), ".claude", "jobs");
export const PANE_SOCKET = join(CONFIG_DIR, "pane.sock");
