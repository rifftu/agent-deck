// Ink drops terminal mouse reports, so Ink reads from this stream instead of
// process.stdin: SGR mouse reports (ESC [ < b ; x ; y M|m) are pulled out and
// emitted on `mouse`, and every other byte passes through to Ink unchanged.
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

export type MouseEvent = { button: number; x: number; y: number; press: boolean };

export const mouse = new EventEmitter();

const REPORT = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g;
const PARTIAL = /\x1b\[<[\d;]*$/;

export const ENABLE = "\x1b[?1000h\x1b[?1006h"; // button presses + SGR encoding
export const DISABLE = "\x1b[?1000l\x1b[?1006l";

class MouseFilteredStdin extends Readable {
  readonly isTTY = process.stdin.isTTY;
  private pending = "";

  constructor() {
    super({ encoding: "utf8" });
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => this.feed(chunk));
    process.stdin.on("end", () => this.push(null));
  }

  private feed(chunk: string) {
    let s = this.pending + chunk;
    this.pending = "";
    const partial = s.match(PARTIAL);
    if (partial) {
      this.pending = partial[0];
      s = s.slice(0, partial.index);
    }
    const rest = s.replace(REPORT, (_m, b, x, y, kind) => {
      mouse.emit("mouse", { button: Number(b), x: Number(x), y: Number(y), press: kind === "M" } satisfies MouseEvent);
      return "";
    });
    if (rest) this.push(rest);
  }

  override _read() {}

  setRawMode(mode: boolean) {
    process.stdin.setRawMode?.(mode);
    return this;
  }

  ref() {
    process.stdin.ref();
    return this;
  }

  unref() {
    process.stdin.unref();
    return this;
  }
}

export const mouseStdin = () => new MouseFilteredStdin() as unknown as NodeJS.ReadStream;
