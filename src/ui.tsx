import { homedir } from "node:os";
import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { forkParentOf, listAgents, modelInfoOf, modelTag, newAgent, removeAgent, stopAgent } from "./claude";
import { switchTo, type DeckContext } from "./deck";
import { mouse, type MouseEvent } from "./mouse";
import { paneRequest } from "./pane";
import { loadTags, saveTags } from "./store";
import { buildGroups, displayName, inheritTags, isActive, resolveParents, type Row } from "./tree";
import type { Agent, Tags } from "./types";

// New agents start here, so it is shown under the title.
const HOME = homedir();
const CWD = process.cwd().startsWith(HOME) ? `~${process.cwd().slice(HOME.length)}` : process.cwd();

type Mode = { kind: "list" } | { kind: "tag" | "new" | "filter"; text: string };

const ICON: Record<string, [string, string]> = {
  working: ["●", "yellow"],
  blocked: ["◐", "magenta"],
  done: ["✓", "green"],
  failed: ["✗", "red"],
  stopped: ["■", "gray"],
};

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

type Line = { kind: "group"; tag: string | null; count: number } | { kind: "row"; row: Row };

export function App({ ctx }: { ctx: DeckContext }) {
  const { exit } = useApp();
  const { rows: height } = useWindowSize();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [tags, setTags] = useState<Tags>(loadTags);
  const [selected, setSelected] = useState<string | undefined>();
  const [attached, setAttached] = useState<string | undefined>();
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [activeOnly, setActiveOnly] = useState(false);
  const [filter, setFilter] = useState("");
  const [message, setMessage] = useState<string>("");
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setAgents(await listAgents(ctx.claude));
    } catch (e) {
      setMessage(String((e as Error).message));
    }
  }, [ctx.claude]);

  useEffect(() => {
    refresh();
    paneRequest({ ping: true })
      .then((r) => setAttached(r.split(" ")[1] || undefined))
      .catch(() => {});
    const t = setInterval(refresh, ctx.config.pollMs);
    return () => clearInterval(t);
  }, [refresh, ctx.config.pollMs]);

  const parents = useMemo(() => resolveParents(agents, forkParentOf), [agents]);
  // Re-read on each poll; unchanged transcripts are served from cache.
  const modelTags = useMemo(() => new Map(agents.map((a) => [a.sessionId, modelTag(modelInfoOf(a))])), [agents]);

  // Forks pick up their parent's tag the first time they are seen.
  useEffect(() => {
    const next = inheritTags(agents, parents, tags);
    if (next) {
      saveTags(next);
      setTags(next);
    }
  }, [agents, parents, tags]);

  const groups = useMemo(
    () => buildGroups(agents, parents, tags, { activeOnly, filter }),
    [agents, parents, tags, activeOnly, filter],
  );

  const lines: Line[] = useMemo(
    () =>
      groups.flatMap((g) => [
        { kind: "group" as const, tag: g.tag, count: g.rows.length },
        ...g.rows.map((row) => ({ kind: "row" as const, row })),
      ]),
    [groups],
  );
  const rowLines = lines.filter((l): l is Extract<Line, { kind: "row" }> => l.kind === "row");
  const selIndex = Math.max(
    0,
    rowLines.findIndex((l) => l.row.agent.sessionId === selected),
  );
  const current = rowLines[selIndex]?.row.agent;

  const move = (delta: number) => {
    const next = rowLines[Math.min(rowLines.length - 1, Math.max(0, selIndex + delta))];
    if (next) setSelected(next.row.agent.sessionId);
  };

  /** Run one action at a time; its returned string (if any) stays in the status line. */
  const act = async (label: string, fn: () => Promise<string | void>) => {
    if (busy.current) return;
    busy.current = true;
    setMessage(`${label}…`);
    try {
      setMessage((await fn()) ?? "");
    } catch (e) {
      setMessage(`${label} failed: ${(e as Error).message}`);
    } finally {
      busy.current = false;
    }
  };

  const open = (a: Agent, focusPane: boolean) =>
    act(`opening ${displayName(a)}`, async () => {
      if (a.kind !== "background") throw new Error("only background agents can be attached");
      await switchTo(ctx, a.id, focusPane);
      setAttached(a.id);
    });

  // Like ctrl-x in `claude agents`: a running agent is stopped, a stopped or
  // finished one is removed from the list. The conversation is kept either way.
  const kill = (a: Agent) => {
    if (a.kind !== "background") return setMessage("only background agents can be stopped or removed");
    const stopping = isActive(a);
    return act(`${stopping ? "stopping" : "removing"} ${displayName(a)}`, async () => {
      const out = stopping ? await stopAgent(ctx.claude, a.id) : await removeAgent(ctx.claude, a.id);
      await refresh();
      if (a.id === attached && !stopping) setAttached(undefined);
      return stopping ? `${out} · press delete again to remove it from the list` : out;
    });
  };

  const setTag = (a: Agent, text: string) => {
    const next = { ...tags, [a.sessionId]: text.trim() || null };
    saveTags(next);
    setTags(next);
  };

  const create = (name: string) =>
    act("starting agent", async () => {
      const id = await newAgent(ctx.claude, ctx.config.claudeArgs, process.cwd(), name.trim() || undefined);
      await refresh();
      await switchTo(ctx, id, true);
      setAttached(id);
    });

  useInput((input, key) => {
    if (mode.kind !== "list") {
      if (key.escape) return setMode({ kind: "list" });
      if (key.return) {
        if (mode.kind === "tag" && current) setTag(current, mode.text);
        if (mode.kind === "new") create(mode.text);
        if (mode.kind === "filter") setFilter(mode.text);
        return setMode({ kind: "list" });
      }
      if (key.backspace || key.delete) return setMode({ ...mode, text: mode.text.slice(0, -1) });
      if (input && !key.ctrl && !key.meta) setMode({ ...mode, text: mode.text + input });
      return;
    }
    if (input === "q") return exit();
    if (key.downArrow || input === "j") return move(1);
    if (key.upArrow || input === "k") return move(-1);
    if (key.pageDown) return move(10);
    if (key.pageUp) return move(-10);
    if (input === "g") return move(-Infinity);
    if (input === "G") return move(Infinity);
    if (key.return && current) return open(current, true);
    if (input === " " && current) return open(current, false);
    if (input === "n") return setMode({ kind: "new", text: "" });
    if (input === "t" && current) return setMode({ kind: "tag", text: tags[current.sessionId] ?? "" });
    if (input === "/") return setMode({ kind: "filter", text: filter });
    if (key.escape && filter) return setFilter("");
    if ((key.backspace || key.delete || (key.ctrl && input === "x")) && current) return void kill(current);
    if (input === "a") return setActiveOnly((v) => !v);
    if (input === "r") return void refresh();
  });

  // Keep the selected row on screen.
  const listHeight = Math.max(3, height - 5); // title, cwd, blank, footer, spare
  const selLine = lines.findIndex((l) => l.kind === "row" && l.row.agent.sessionId === current?.sessionId);
  const start = Math.min(Math.max(0, selLine - Math.floor(listHeight / 2)), Math.max(0, lines.length - listHeight));
  const shown = lines.slice(start, start + listHeight);


  // Mouse: click selects a row, double-click opens it, wheel scrolls.
  // Screen rows 1-2 are the title and cwd, so row y shows shown[y - 3].
  const view = useRef({ shown, open, move });
  view.current = { shown, open, move };
  const lastClick = useRef<{ id: string; at: number } | undefined>(undefined);
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (!e.press) return;
      const v = view.current;
      if (e.button === 64) return v.move(-3);
      if (e.button === 65) return v.move(3);
      if (e.button !== 0) return;
      const line = v.shown[e.y - 3];
      if (line?.kind !== "row") return;
      const a = line.row.agent;
      const now = Date.now();
      const prev = lastClick.current;
      setSelected(a.sessionId);
      if (prev && prev.id === a.sessionId && now - prev.at < 400) {
        lastClick.current = undefined;
        v.open(a, true);
      } else {
        lastClick.current = { id: a.sessionId, at: now };
      }
    };
    mouse.on("mouse", onMouse);
    return () => void mouse.off("mouse", onMouse);
  }, []);

  const prompt =
    mode.kind === "tag"
      ? `tag for ${current ? displayName(current) : "?"} (empty = none): `
      : mode.kind === "new"
        ? "new agent name (optional): "
        : mode.kind === "filter"
          ? "filter: "
          : "";

  return (
    <Box flexDirection="column" width="100%">
      <Clip>
        <Text>
          <Text bold>agent-deck</Text>
          <Text dimColor>
            {"  "}
            {agents.length} agents{activeOnly ? " · active only" : ""}
            {filter ? ` · filter "${filter}"` : ""}
          </Text>
        </Text>
      </Clip>
      <Clip>
        <Text dimColor>{CWD}</Text>
      </Clip>
      {shown.map((l, i) =>
        l.kind === "group" ? (
          <Clip key={`g${start + i}`}>
            <Text bold color="cyan">
              {l.tag ?? "untagged"} <Text dimColor>({l.count})</Text>
            </Text>
          </Clip>
        ) : (
          <RowLine
            key={l.row.agent.sessionId}
            row={l.row}
            selected={l.row.agent.sessionId === current?.sessionId}
            attached={l.row.agent.id === attached}
            modelTag={modelTags.get(l.row.agent.sessionId) ?? ""}
          />
        ),
      )}
      <Box marginTop={1}>
        {mode.kind !== "list" ? (
          <Clip>
            <Text>
              {prompt}
              {mode.text}
              <Text inverse> </Text>
            </Text>
          </Clip>
        ) : message ? (
          <Clip>
            <Text color="yellow">{message}</Text>
          </Clip>
        ) : (
          <Clip>
            <Text dimColor>⏎/double-click open · space preview · n new · ⌫ stop/remove · t tag · / filter · a active · q quit</Text>
          </Clip>
        )}
      </Box>
    </Box>
  );
}

function RowLine({
  row,
  selected,
  attached,
  modelTag,
}: {
  row: Row;
  selected: boolean;
  attached: boolean;
  modelTag: string;
}) {
  const a = row.agent;
  const [icon, color] = ICON[a.state] ?? ["?", "white"];
  const detail = a.waitingFor ?? (a.state === "working" ? a.status : undefined);
  return (
    <Clip>
      <Text
        inverse={selected}
        backgroundColor={attached && !selected ? "blue" : undefined}
        color={attached && !selected ? "whiteBright" : undefined}
        dimColor={row.context && !selected && !attached}
      >
        <Text dimColor={!selected}>{modelTag.padEnd(6)}</Text>
        <Text dimColor={!selected}>{row.guide}</Text>
        <Text color={color}>{icon}</Text> {row.label}
        {row.parentElsewhere ? <Text dimColor> ⑂ from {row.parentElsewhere}</Text> : null}
        <Text dimColor>
          {"  "}
          {ago(a.startedAt)}
          {a.kind !== "background" ? ` · ${a.kind}` : ""}
          {detail ? ` · ${detail}` : ""}
        </Text>
      </Text>
    </Clip>
  );
}

/**
 * One terminal line: content is laid out wide and anything past the window
 * edge is cut off (no wrap, no ellipsis). Width is "100%" rather than a
 * number from React state, because Ink redraws on resize before React
 * re-renders, and a stale numeric width would make lines wrap.
 */
function Clip({ children }: { children: React.ReactNode }) {
  return (
    <Box width="100%" overflowX="hidden">
      <Box width={1000} flexShrink={0}>
        {children}
      </Box>
    </Box>
  );
}
