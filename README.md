# ledgermath mesh

AWS inter-region round trips, measured daily on real EC2 boxes by [LedgerMath](https://ledgermath.com), drawn as pings flying across a braille world map in your terminal.

![ledgermath mesh: pings from Frankfurt racing to six other AWS Regions, with p50/p99 histograms](docs/screenshot.png)

<sub>Rendered from the app's cell grid by `scripts/shot.ts`. In a terminal the dots are your font's braille.</sub>

Pick an origin Region and it pings all seven Regions at once. Each ping takes as long as a real round trip: its time is **drawn from LedgerMath's measured histogram** for that pair, so you see the jitter and the tail, not just an average. Time runs 10× slower so you can watch it.

- **Map:** the world in braille dots. It pans to the origin, and arcs fan out to each Region. A ping flies out, lands, and flies back; the label shows its RTT when it gets back.
- **Race timeline:** a clock and a time axis. The cursor sweeps right, each Region lands at its RTT, and `┼` marks where its p50 says it should land.
- **Panel:** every target, fastest first, with this ping's live time and the pair's full distribution. Bars past the p99 are pink.
- **Close-up:** the pair with the widest tail, with p50 and p99 rules, the napkin-math floor (light in fiber along the great circle), and each run's p50.

## Run it

```sh
bun install
bun start                 # live numbers from api.ledgermath.com
bun start --origin eu-central-1 --slowmo 20
bun run dev               # bundled snapshot, no network
```

Or build one binary with the snapshot inside: `bun run build`, then `./dist/lmesh`.

| key | does |
|---|---|
| `←` `→` / `1`–`7` | change the origin (autoplay stops) |
| `↑` `↓` | focus one pair: brighter arc, its close-up |
| `space` | pause |
| `+` `-` | less / more slow-mo (1×, 2×, 5×, 10×, 20×, 50×) |
| `t` | TCP or TLS handshake RTT |
| `a` | autoplay: tour the Regions west to east |
| `r` / `enter` | ping again |
| `q` / `esc` | quit |

Flags: `--origin <region>`, `--slowmo <n>`, `--tls`, `--manual`, `--offline`, `--refresh`, `--fps <n>`, `--truecolor`, `--colors <depth>`, `--no-clock`. See `--help`.

It looks best in a 24-bit color terminal (Ghostty, kitty, WezTerm, iTerm2) at 120×36 or larger. If the colors look flat, your terminal may not set `COLORTERM`: pass `--truecolor`.

## Recording a clip

[`demo.tape`](demo.tape) records a 1600×900 clip with [VHS](https://github.com/charmbracelet/vhs): `vhs demo.tape` writes `demo.mp4` and `demo.gif`. In 12 seconds it draws the map in, sends a full wave from N. Virginia, then pans to Ireland and pings from there. For a single dramatic wave, start from Frankfurt: Tokyo is 228 ms away, and the Singapore histogram has a long tail.

## The numbers

All data comes from LedgerMath's [`net_region_mesh`](https://ledgermath.com/docs/benchmarks/net_region_mesh) benchmark through its static JSON API at [`api.ledgermath.com/v1`](https://ledgermath.com/docs/api/index.md):

- A box in each of 7 Regions opens TCP and TLS connections to all 7 S3 regional endpoints, which makes 49 directed pairs. Each sample's **TCP RTT** is the handshake (SYN out, SYN-ACK back). **TLS RTT** is the TLS 1.3 handshake, and includes the server's signature.
- For each pair the app takes the Series on `c8i.2xlarge`, the instance type every Region's box uses, and reads its pooled `ops_v1` histogram: every probe from every counted run. p50 and p99 are LedgerMath's. Where a pool has fewer than 100 probes it has no p99, so the max is shown and labeled `max`.
- Histogram bins are decoded as LedgerMath defines them: 64 bins per doubling from 128 ns, each at most 1/64 as wide as its lower edge.
- **Fiber floor** = 2 × great-circle distance ÷ 200 km/ms. That is the round trip if the cable ran straight and light in glass did nothing else. The gap between it and the p50 is longer cable paths plus router hops.

Numbers are cached in `~/.cache/lmesh/mesh.json` for 3 hours. If the API can't be reached, the app falls back to the last cache, then to `data/snapshot.json`. Run `bun run snapshot` to refresh the snapshot.

## Development

```sh
bun test                  # data decoding, the sim's timing, the map, rendered screens
bun check                 # types
bun run shot -- --size 160x45 --at 2550 --origin eu-central-1 --out /tmp/shot.svg   # SVG + PNG of a frame
```

- `src/data.ts`: the LedgerMath API, histogram decoding, sampling, the cache
- `src/sim.ts`: waves, phases (intro → flight → hold → pan), slow-mo
- `src/geo/`: Natural Earth land (rebuild with `scripts/build-geo.ts`) on a Miller projection that pans by shifting a mask
- `src/render/`: a braille compositor with layer priorities and a per-cell glow
- `src/view/`: map, panel, timeline

Built with [tui](https://tui-sdk.dev). Data: [LedgerMath](https://ledgermath.com), an open-source project in the spirit of [NapkinMath](https://github.com/sirupsen/napkin-math). Land: [Natural Earth](https://www.naturalearthdata.com/) (public domain).
