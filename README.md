# agent-deck

A tree view and switcher for Claude Code background agents, in a Ghostty split.
It sits on top of Claude Code: agents are still created, forked and run by
`claude --bg` / `claude agents`. agent-deck only lists them and attaches to them.

## Use

Run `agent-deck` in a Ghostty split, from the folder new agents should start in (shown under the title). The first time you open an agent, it
creates a second split next to it that runs `claude attach <id>`. Opening
another agent swaps what that split shows; the agent you leave keeps running.

| Key | Action |
|---|---|
| `↑/↓` `j/k` `g/G` | Move |
| `⏎` | Open the agent in the Claude split and focus it (the open agent has a blue background) |
| `space` | Open it there but keep focus in the list |
| `n` | New background agent with no first prompt (optional name) |
| `delete` / `ctrl-x` | Stop a running agent; press again to remove it from the list (`claude stop`, then `claude rm`). The conversation is kept: `claude --resume` still lists it. `rm` refuses if the agent's worktree has unpushed work |
| `t` | Set the tag (empty input = no tag) |
| `/` | Filter by name or tag (`esc` clears) |
| `a` | Toggle active agents only (finished parents stay as dimmed context) |
| Click / double-click | Select / open (same as `⏎`) |
| Mouse wheel | Scroll |
| `q` | Quit |

Mouse tracking is on while agent-deck runs, so hold `shift` to select text in its split.

## How it works

- **List:** polls `claude agents --json --all`.
- **Fork tree:** reads `forkParentSessionId` from
  `~/.claude/jobs/<id>/state.json`. If that's missing, it splits the name on the
  last `⑂` and picks the newest earlier agent with that exact name.
- **Tags:** one per agent, in `~/.config/agent-deck/tags.json`, keyed by session
  ID so renames don't matter. A fork copies its parent's tag the first time it
  is seen. Setting an empty tag stores `null`, which stops inheritance.
- **Switching:** the Claude split runs `agent-deck pane`, which listens on
  `~/.config/agent-deck/pane.sock`. On a switch it sends SIGTERM to its
  `claude attach` child (the agent keeps running), resets the terminal modes the
  attach left on, and starts `claude attach <new-id>`. Ghostty's AppleScript
  (1.3+) creates and focuses the split by its terminal ID, so other splits are
  never touched.

## Model tag

Each row starts with `[model-effort]`: `F/O/S/H` for Fable, Opus, Sonnet,
Haiku, and `L/M/H/xH/Mx/U` for low, medium, high, xhigh, max, ultra. It comes
from the agent's latest main-thread `api-request` record in its transcript (an
internal format), so `/model` and `/effort` changes show up; the launch flags
are the fallback. A new agent that hasn't called the model yet shows nothing.

## Config

`~/.config/agent-deck/config.json` (all optional):

```json
{
  "claudeArgs": ["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions"],
  "splitDirection": "right",
  "pollMs": 3000
}
```

`claudeArgs` are passed to `claude --bg` for agents created with `n`.

## Develop

```sh
bun install
bun test
bun run typecheck
bun link   # puts `agent-deck` on PATH
```
