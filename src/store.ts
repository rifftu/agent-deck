import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "./paths";
import type { Tags } from "./types";

export type Config = {
  /** Extra args for `claude --bg` when creating an agent. */
  claudeArgs: string[];
  /** Direction of the Claude split relative to the manager. */
  splitDirection: "right" | "left" | "down" | "up";
  pollMs: number;
};

const DEFAULT_CONFIG: Config = {
  claudeArgs: ["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions"],
  splitDirection: "right",
  pollMs: 3000,
};

/** Runtime state: which Ghostty terminal is the Claude pane. */
export type DeckState = { paneTerminalId?: string };

function readJson<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(join(CONFIG_DIR, name), "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(name: string, value: unknown) {
  mkdirSync(CONFIG_DIR, { recursive: true });
  const path = join(CONFIG_DIR, name);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

export const loadConfig = (): Config => ({ ...DEFAULT_CONFIG, ...readJson<Partial<Config>>("config.json", {}) });
export const loadTags = (): Tags => readJson<Tags>("tags.json", {});
export const saveTags = (tags: Tags) => writeJson("tags.json", tags);
export const loadState = (): DeckState => readJson<DeckState>("state.json", {});
export const saveState = (state: DeckState) => writeJson("state.json", state);
