#!/usr/bin/env bun
/**
 * ledgermath mesh — AWS inter-region round trips from LedgerMath's daily benchmarks, drawn as
 * pings flying across a braille world map.
 */
import { type ColorDepth, colorDepthOf, runApp } from "tui";
import { createMesh, DEFAULTS, type Options } from "./src/app.ts";
import { REGIONS } from "./src/regions.ts";

const HELP = `ledgermath mesh — AWS inter-region RTT, live from ledgermath.com

usage: lmesh [options]

  --origin <region>   start from this Region (${REGIONS.map((r) => r.code).join(", ")})
  --slowmo <n>        slow time down n× (default ${DEFAULTS.slowmo}; 1 is real time)
  --tls               show the TLS handshake round trip instead of TCP
  --manual            don't tour the Regions on its own
  --offline           use the bundled snapshot, no network
  --refresh           skip the cache and fetch fresh numbers
  --fps <n>           frames a second (default ${DEFAULTS.fps})
  --truecolor         force 24-bit color (for terminals that don't set COLORTERM)
  --colors <depth>    force truecolor, 256, or 16
  --no-clock          hide the big sim clock on the map
  -h, --help          this

keys: ←→ origin · 1-7 pick origin · ↑↓ focus a pair · space pause · +/- speed · t tcp/tls
      a autoplay · r ping again · q quit
`;

/**
 * The terminal's colors: tui reads COLORTERM and TERM; terminals known to draw 24-bit color are
 * taken at their word even when they don't set COLORTERM (over SSH, say).
 */
function detectColors(env: Record<string, string | undefined>): ColorDepth {
  const depth = colorDepthOf(env);
  if (depth === "truecolor" || depth === "none") return depth;
  const program = env.TERM_PROGRAM ?? "";
  const term = env.TERM ?? "";
  if (["iTerm.app", "WezTerm", "ghostty", "vscode", "Hyper", "Tabby", "rio"].includes(program)) return "truecolor";
  if (/kitty|ghostty|alacritty|foot|wezterm|direct/.test(term) || env.WT_SESSION || env.KITTY_WINDOW_ID) return "truecolor";
  return depth;
}

let colors: ColorDepth = detectColors(process.env);

function parse(argv: string[]): Options {
  const options = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = () => {
      const value = argv[++i];
      if (value == null) fail(`${arg} needs a value`);
      return value;
    };
    switch (arg) {
      case "mesh":
        break;
      case "--origin": {
        const code = next();
        if (!REGIONS.some((region) => region.code === code)) fail(`unknown region ${code}`);
        options.origin = code;
        break;
      }
      case "--slowmo": {
        const value = Number(next());
        if (!(value > 0)) fail("--slowmo takes a positive number");
        options.slowmo = value;
        break;
      }
      case "--fps": {
        const value = Number(next());
        if (!(value >= 1 && value <= 120)) fail("--fps takes 1 to 120");
        options.fps = value;
        break;
      }
      case "--tls":
        options.metric = "tls_rtt";
        break;
      case "--manual":
        options.autoplay = false;
        break;
      case "--offline":
        options.offline = true;
        break;
      case "--refresh":
        options.refresh = true;
        break;
      case "--truecolor":
        colors = "truecolor";
        break;
      case "--colors": {
        const value = next();
        if (!["truecolor", "256", "16", "none"].includes(value)) fail("--colors takes truecolor, 256, 16 or none");
        colors = value as ColorDepth;
        break;
      }
      case "--no-clock":
        options.clock = false;
        break;
      case "-h":
      case "--help":
        process.stdout.write(HELP);
        process.exit(0);
      default:
        fail(`unknown option ${arg}`);
    }
  }
  return options;
}

function fail(message: string): never {
  process.stderr.write(`lmesh: ${message}\n\n${HELP}`);
  process.exit(2);
}

const options = parse(process.argv.slice(2));
const mesh = createMesh(options, () => app.stop());
const app = runApp({ fps: options.fps, colors, view: mesh.view, keys: mesh.keys });
const start = mesh.start;
start().catch((error) => {
  app.stop();
  process.stderr.write(`lmesh: ${error instanceof Error ? error.message : error}\n`);
  process.exit(1);
});
await app.done();
process.exit(0);
