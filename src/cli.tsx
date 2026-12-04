#!/usr/bin/env bun
import { render } from "ink";
import { claudeBin } from "./claude";
import { focusedTerminalId } from "./ghostty";
import { runPane } from "./pane";
import { DISABLE, ENABLE, mouseStdin } from "./mouse";
import { loadConfig } from "./store";
import { App } from "./ui";

const args = process.argv.slice(2);

if (args[0] === "pane") {
  const i = args.indexOf("--claude");
  await runPane(i >= 0 && args[i + 1] ? args[i + 1] : claudeBin());
} else if (args[0] === "-h" || args[0] === "--help") {
  console.log(`agent-deck: a tree view and switcher for Claude Code background agents.

Run it in a Ghostty split. Selecting an agent opens it in a second split
(created on first use) running \`claude attach <id>\`.

Config: ~/.config/agent-deck/config.json  (claudeArgs, splitDirection, pollMs)
Tags:   ~/.config/agent-deck/tags.json`);
} else {
  // The terminal that just ran this command is the focused one.
  const managerTerminalId = process.env.TERM_PROGRAM === "ghostty" ? await focusedTerminalId().catch(() => undefined) : undefined;
  const ctx = { claude: claudeBin(), config: loadConfig(), managerTerminalId };
  // Ink erases its last frame by line count, which goes wrong once the terminal
  // reflows lines on resize. Use the alternate screen and repaint from a clean
  // screen on every resize. (Registered before render() so it runs first.)
  const clearScreen = () => process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
  clearScreen(); // start from an empty terminal
  process.stdout.on("resize", clearScreen);
  const app = render(<App ctx={ctx} />, { exitOnCtrlC: true, alternateScreen: true, stdin: mouseStdin() });
  process.stdout.write(ENABLE);
  process.on("exit", () => process.stdout.write(DISABLE));
  await app.waitUntilExit();
  process.exit(0);
}
