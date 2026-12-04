// The Claude split runs this: it keeps one `claude attach <id>` child and
// swaps it when the manager asks over a unix socket.
import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import type { Subprocess } from "bun";
import { PANE_SOCKET } from "./paths";

// Undo modes Claude's UI turns on (mouse, focus, paste, kitty keys, alt screen)
// when its attach client is killed before it can clean up.
const RESET =
  "\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1015l\x1b[?1004l\x1b[?2004l" +
  "\x1b[<99u\x1b[>4;0m\x1b[?1049l\x1b[?25h\x1b[0m\x1b[2J\x1b[3J\x1b[H";

export async function runPane(claude: string) {
  let child: Subprocess | undefined;
  let current: string | undefined;

  const idle = (msg: string) => {
    process.stdout.write(`${RESET}\x1b[2m agent-deck · ${msg}\x1b[0m\n`);
  };

  async function attach(id: string) {
    if (child) {
      const old = child;
      child = undefined;
      old.kill("SIGTERM");
      await old.exited;
    }
    process.stdout.write(RESET);
    const proc = Bun.spawn([claude, "attach", id], { stdio: ["inherit", "inherit", "inherit"] });
    child = proc;
    current = id;
    proc.exited.then((code) => {
      if (child !== proc) return; // replaced by a newer attach
      child = undefined;
      idle(`detached from ${id}${code ? ` (exit ${code})` : ""}. Pick an agent in the list.`);
    });
  }

  // Ctrl-C belongs to the attached Claude session, not to this wrapper.
  process.on("SIGINT", () => {});

  mkdirSync(dirname(PANE_SOCKET), { recursive: true });
  rmSync(PANE_SOCKET, { force: true });
  let queue = Promise.resolve();
  Bun.listen<{ buf: string }>({
    unix: PANE_SOCKET,
    socket: {
      open(s) {
        s.data = { buf: "" };
      },
      data(s, chunk) {
        s.data.buf += chunk.toString();
        let nl: number;
        while ((nl = s.data.buf.indexOf("\n")) >= 0) {
          const line = s.data.buf.slice(0, nl);
          s.data.buf = s.data.buf.slice(nl + 1);
          let msg: { attach?: string; ping?: true };
          try {
            msg = JSON.parse(line);
          } catch {
            s.write("error bad json\n");
            continue;
          }
          if (msg.ping) {
            s.write(`ok ${current ?? ""}\n`);
          } else if (msg.attach && /^[0-9a-f-]+$/.test(msg.attach)) {
            const id = msg.attach;
            queue = queue.then(() => attach(id)).catch(() => {});
            s.write("ok\n");
          } else {
            s.write("error unknown request\n");
          }
        }
      },
    },
  });

  const cleanup = () => {
    child?.kill("SIGTERM");
    rmSync(PANE_SOCKET, { force: true });
    process.exit(0);
  };
  process.on("SIGHUP", cleanup);
  process.on("SIGTERM", cleanup);

  idle("waiting. Pick an agent in the list.");
}

/** Send one request to the pane wrapper. Throws if no pane is listening. */
export function paneRequest(msg: object, timeoutMs = 1500): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("pane did not answer")), timeoutMs);
    Bun.connect({
      unix: PANE_SOCKET,
      socket: {
        open(s) {
          s.write(`${JSON.stringify(msg)}\n`);
        },
        data(s, chunk) {
          buf += chunk.toString();
          if (buf.includes("\n")) {
            clearTimeout(timer);
            s.end();
            resolve(buf.trim());
          }
        },
        error(_s, e) {
          clearTimeout(timer);
          reject(e);
        },
      },
    }).catch((e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}
