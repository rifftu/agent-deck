import { describe, expect, test } from "bun:test";
import { buildGroups, inheritTags, resolveParents } from "./tree";
import type { Agent } from "./types";

let t = 0;
const agent = (sessionId: string, name: string, state = "done", startedAt = ++t): Agent => ({
  id: sessionId.slice(0, 8),
  sessionId,
  name,
  kind: "background",
  cwd: "/repo",
  startedAt,
  state,
});

const opts = { activeOnly: false, filter: "" };

describe("resolveParents", () => {
  test("prefers the recorded parent id over the name", () => {
    const a = agent("a", "main");
    const b = agent("b", "other");
    const c = agent("c", "main ⑂ question");
    const parents = resolveParents([a, b, c], (x) => (x.sessionId === "c" ? "b" : undefined));
    expect(parents.get("c")).toBe("b");
  });

  test("falls back to the newest earlier agent with the prefix name", () => {
    const old = agent("old", "main");
    const recent = agent("recent", "main");
    const fork = agent("fork", "main ⑂ q");
    const later = agent("later", "main");
    const parents = resolveParents([old, recent, fork, later], () => undefined);
    expect(parents.get("fork")).toBe("recent");
  });

  test("splits on the last fork mark for forks of forks", () => {
    const a = agent("a", "main");
    const b = agent("b", "main ⑂ one");
    const c = agent("c", "main ⑂ one ⑂ two");
    const parents = resolveParents([a, b, c], () => undefined);
    expect(parents.get("b")).toBe("a");
    expect(parents.get("c")).toBe("b");
  });

  test("ignores a recorded parent that is not in the list", () => {
    const a = agent("a", "solo");
    expect(resolveParents([a], () => "gone").size).toBe(0);
  });
});

describe("inheritTags", () => {
  test("copies a tag down a fork chain and respects explicit untagging", () => {
    const a = agent("a", "main");
    const b = agent("b", "main ⑂ x");
    const c = agent("c", "main ⑂ x ⑂ y");
    const d = agent("d", "main ⑂ z");
    const parents = resolveParents([a, b, c, d], () => undefined);
    const next = inheritTags([a, b, c, d], parents, { a: "infra", d: null });
    expect(next).toEqual({ a: "infra", b: "infra", c: "infra", d: null });
  });

  test("returns undefined when nothing changes", () => {
    const a = agent("a", "main");
    expect(inheritTags([a], new Map(), {})).toBeUndefined();
  });
});

describe("buildGroups", () => {
  test("groups by tag with untagged last, and nests forks", () => {
    const a = agent("a", "main");
    const b = agent("b", "main ⑂ question");
    const c = agent("c", "loose");
    const parents = resolveParents([a, b, c], () => undefined);
    const groups = buildGroups([a, b, c], parents, { a: "deck", b: "deck" }, opts);
    expect(groups.map((g) => g.tag)).toEqual(["deck", null]);
    expect(groups[0].rows.map((r) => [r.label, r.depth])).toEqual([
      ["main", 0],
      ["⑂ question", 1],
    ]);
  });

  test("a fork retagged into another group shows where it came from", () => {
    const a = agent("a", "main");
    const b = agent("b", "main ⑂ q");
    const parents = resolveParents([a, b], () => undefined);
    const groups = buildGroups([a, b], parents, { a: "one", b: "two" }, opts);
    const row = groups.find((g) => g.tag === "two")!.rows[0];
    expect(row.depth).toBe(0);
    expect(row.parentElsewhere).toBe("main");
  });

  test("active-only keeps finished ancestors as context", () => {
    const a = agent("a", "main", "done");
    const b = agent("b", "main ⑂ q", "working");
    const c = agent("c", "finished", "done");
    const parents = resolveParents([a, b, c], () => undefined);
    const [g] = buildGroups([a, b, c], parents, {}, { activeOnly: true, filter: "" });
    expect(g.rows.map((r) => [r.agent.sessionId, r.context])).toEqual([
      ["a", true],
      ["b", false],
    ]);
  });

  test("roots are ordered by their newest descendant", () => {
    const a = agent("a", "older root", "done", 1);
    const b = agent("b", "newer root", "done", 5);
    const c = agent("c", "older root ⑂ recent", "done", 9);
    const parents = resolveParents([a, b, c], () => undefined);
    const [g] = buildGroups([a, b, c], parents, {}, opts);
    expect(g.rows.map((r) => r.agent.sessionId)).toEqual(["a", "c", "b"]);
  });
});

import { modelTag } from "./claude";
describe("modelTag", () => {
  test("maps model ids and effort levels", () => {
    expect(modelTag({ model: "claude-opus-5-5", effort: "medium" })).toBe("[O-M]");
    expect(modelTag({ model: "claude-fable-5-2", effort: "xhigh" })).toBe("[F-xH]");
    expect(modelTag({ model: "sonnet", effort: "max" })).toBe("[S-Mx]");
    expect(modelTag({ model: "claude-haiku-5-5", effort: "ultra" })).toBe("[H-U]");
    expect(modelTag({ model: "claude-opus-5-5" })).toBe("[O-?]");
    expect(modelTag({})).toBe("");
  });
});

describe("tree guides", () => {
  test("draw ├─ └─ │ connectors from visible siblings", () => {
    const r = agent("r", "main", "done", 1);
    const a = agent("a", "main ⑂ a", "done", 2);
    const a1 = agent("a1", "main ⑂ a ⑂ x", "done", 3);
    const b = agent("b", "main ⑂ b", "done", 4);
    const b1 = agent("b1", "main ⑂ b ⑂ y", "done", 5);
    const all = [r, a, a1, b, b1];
    const [g] = buildGroups(all, resolveParents(all, () => undefined), {}, opts);
    expect(g.rows.map((row) => row.guide)).toEqual(["", "├─ ", "│ └─ ", "└─ ", "  └─ "]);
  });
});
