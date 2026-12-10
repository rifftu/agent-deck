import type { Agent, Tags } from "./types";

export const FORK_MARK = " ⑂ ";

const ACTIVE = new Set(["working", "blocked"]);
export const isActive = (a: Agent) => ACTIVE.has(a.state);

/**
 * sessionId -> parent sessionId.
 * Uses the ID Claude Code recorded for the fork when there is one; otherwise
 * splits the name on the last "⑂" and picks the newest earlier agent with
 * exactly that name.
 */
export function resolveParents(
  agents: Agent[],
  recordedParent: (a: Agent) => string | undefined,
): Map<string, string> {
  const bySession = new Map(agents.map((a) => [a.sessionId, a]));
  const parents = new Map<string, string>();
  for (const a of agents) {
    const recorded = recordedParent(a);
    if (recorded && recorded !== a.sessionId && bySession.has(recorded)) {
      parents.set(a.sessionId, recorded);
      continue;
    }
    const name = a.name ?? "";
    const cut = name.lastIndexOf(FORK_MARK);
    if (cut < 0) continue;
    const parentName = name.slice(0, cut);
    let best: Agent | undefined;
    for (const c of agents) {
      if (c === a || c.name !== parentName || c.startedAt > a.startedAt) continue;
      if (!best || c.startedAt > best.startedAt) best = c;
    }
    if (best) parents.set(a.sessionId, best.sessionId);
  }
  breakCycles(parents);
  return parents;
}

function breakCycles(parents: Map<string, string>) {
  for (const start of [...parents.keys()]) {
    const seen = new Set<string>([start]);
    let cur = parents.get(start);
    while (cur !== undefined) {
      if (seen.has(cur)) {
        parents.delete(start);
        break;
      }
      seen.add(cur);
      cur = parents.get(cur);
    }
  }
}

/**
 * Copy a parent's tag onto forks that have no tag entry yet, so a fork keeps
 * the tag even if the parent is later retagged or removed. A `null` entry
 * (explicitly untagged) is left alone. Returns the new tags, or undefined if
 * nothing changed.
 */
export function inheritTags(agents: Agent[], parents: Map<string, string>, tags: Tags): Tags | undefined {
  const next = { ...tags };
  let changed = false;
  // Repeat so chains (grandparent -> parent -> fork) settle in one call.
  for (let pass = 0; pass < agents.length; pass++) {
    let progressed = false;
    for (const a of agents) {
      if (a.sessionId in next) continue;
      const p = parents.get(a.sessionId);
      const tag = p === undefined ? undefined : next[p];
      if (typeof tag === "string") {
        next[a.sessionId] = tag;
        changed = progressed = true;
      }
    }
    if (!progressed) break;
  }
  return changed ? next : undefined;
}

export type Row = {
  agent: Agent;
  depth: number;
  /** Tree connectors before the row, e.g. "│ └─ " (empty for roots). */
  guide: string;
  label: string;
  /** Set when the parent exists but sits in another tag group. */
  parentElsewhere?: string;
  /** Shown only to keep a matching descendant in context. */
  context: boolean;
};

export type Group = { tag: string | null; rows: Row[] };

export type ViewOptions = { activeOnly: boolean; filter: string };

export function displayName(a: Agent): string {
  return a.name?.trim() || a.id;
}

function forkLabel(a: Agent, parent: Agent | undefined): string {
  const name = displayName(a);
  if (!parent) return name;
  const prefix = displayName(parent) + FORK_MARK;
  return name.startsWith(prefix) ? `⑂ ${name.slice(prefix.length)}` : name;
}

/** Group agents by tag (tagged groups A–Z, untagged last), each as a fork forest. */
export function buildGroups(agents: Agent[], parents: Map<string, string>, tags: Tags, opts: ViewOptions): Group[] {
  const bySession = new Map(agents.map((a) => [a.sessionId, a]));
  const tagOf = (a: Agent) => tags[a.sessionId] ?? null;
  const filter = opts.filter.trim().toLowerCase();
  const matches = (a: Agent) =>
    (!opts.activeOnly || isActive(a)) &&
    (!filter || displayName(a).toLowerCase().includes(filter) || (tagOf(a) ?? "").toLowerCase().includes(filter));

  const byTag = new Map<string | null, Agent[]>();
  for (const a of agents) {
    const t = tagOf(a);
    byTag.set(t, [...(byTag.get(t) ?? []), a]);
  }

  const groups: Group[] = [];
  for (const [tag, members] of byTag) {
    const inGroup = new Set(members.map((a) => a.sessionId));
    const children = new Map<string, Agent[]>();
    const roots: Agent[] = [];
    for (const a of members) {
      const p = parents.get(a.sessionId);
      if (p !== undefined && inGroup.has(p)) children.set(p, [...(children.get(p) ?? []), a]);
      else roots.push(a);
    }

    // Newest activity in a subtree, and whether anything in it matches.
    const latest = new Map<string, number>();
    const visible = new Map<string, boolean>();
    const walk = (a: Agent): void => {
      let t = a.startedAt;
      let vis = matches(a);
      for (const c of children.get(a.sessionId) ?? []) {
        walk(c);
        t = Math.max(t, latest.get(c.sessionId)!);
        vis ||= visible.get(c.sessionId)!;
      }
      latest.set(a.sessionId, t);
      visible.set(a.sessionId, vis);
    };
    roots.forEach(walk);

    const rows: Row[] = [];
    // `trail` has one entry per ancestor below the root: true if that ancestor
    // was the last visible child of its parent (so no "│" continues past it).
    const emit = (a: Agent, depth: number, trail: boolean[], isLast: boolean) => {
      const parent = bySession.get(parents.get(a.sessionId) ?? "");
      const sameGroup = parent !== undefined && inGroup.has(parent.sessionId);
      rows.push({
        agent: a,
        depth,
        guide: depth === 0 ? "" : `${trail.map((last) => (last ? "  " : "│ ")).join("")}${isLast ? "└─" : "├─"} `,
        label: forkLabel(a, sameGroup ? parent : undefined),
        parentElsewhere: parent && !sameGroup ? displayName(parent) : undefined,
        context: !matches(a),
      });
      const kids = (children.get(a.sessionId) ?? [])
        .filter((c) => visible.get(c.sessionId))
        .sort((x, y) => x.startedAt - y.startedAt);
      const childTrail = depth === 0 ? [] : [...trail, isLast];
      kids.forEach((c, i) => emit(c, depth + 1, childTrail, i === kids.length - 1));
    };
    roots
      .filter((r) => visible.get(r.sessionId))
      .sort((x, y) => latest.get(y.sessionId)! - latest.get(x.sessionId)!)
      .forEach((r) => emit(r, 0, [], true));
    if (rows.length) groups.push({ tag, rows });
  }

  return groups.sort((x, y) => {
    if (x.tag === null) return 1;
    if (y.tag === null) return -1;
    return x.tag.localeCompare(y.tag);
  });
}
