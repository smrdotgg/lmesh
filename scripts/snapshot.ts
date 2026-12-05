#!/usr/bin/env bun
/** Refreshes data/snapshot.json, the mesh the app falls back to offline: `bun run snapshot`. */
import { fetchMesh } from "../src/data.ts";

const mesh = await fetchMesh((done, total, label) => process.stderr.write(`\r${done}/${total} ${label}`.padEnd(48)));
process.stderr.write("\n");
const out = new URL("../data/snapshot.json", import.meta.url);
await Bun.write(out, JSON.stringify(mesh, null, 0) + "\n");
console.log(`wrote ${mesh.pairs.length} pairs, newest run ${mesh.newestRunAt}`);
