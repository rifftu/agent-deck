// Ghostty 1.3+ AppleScript bridge. Terminal ids are stable UUIDs.

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

async function osa(script: string): Promise<string> {
  const proc = Bun.spawn(["osascript", "-e", `tell application "Ghostty"\n${script}\nend tell`], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`Ghostty AppleScript failed: ${err.trim()}`);
  return out.trim();
}

export const focusedTerminalId = () => osa("return id of focused terminal of selected tab of front window");

export async function terminalExists(id: string): Promise<boolean> {
  try {
    return (await osa(`return exists terminal id ${q(id)}`)) === "true";
  } catch {
    return false;
  }
}

/** Split `fromId`, run `command` in the new split, and return the new terminal id. */
export function split(fromId: string, direction: string, command: string, cwd: string): Promise<string> {
  return osa(
    [
      "set cfg to new surface configuration",
      `set command of cfg to ${q(command)}`,
      `set initial working directory of cfg to ${q(cwd)}`,
      `set t to split (terminal id ${q(fromId)}) direction ${direction} with configuration cfg`,
      "return id of t",
    ].join("\n"),
  );
}

export const focus = (id: string) => osa(`focus terminal id ${q(id)}`).then(() => undefined);
