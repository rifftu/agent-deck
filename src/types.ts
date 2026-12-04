export type AgentState = "working" | "blocked" | "done" | "failed" | "stopped" | string;

/** One row of `claude agents --json --all`. */
export type Agent = {
  id: string;
  sessionId: string;
  name?: string;
  kind: string;
  cwd: string;
  startedAt: number;
  state: AgentState;
  status?: string;
  waitingFor?: string;
  pid?: number;
};

/** sessionId -> tag. `null` means explicitly untagged (blocks inheritance). */
export type Tags = Record<string, string | null>;
