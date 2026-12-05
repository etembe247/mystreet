import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SOURCE = path.join(ROOT, "supabase/schema.sql");
const raw = readFileSync(SOURCE, "utf8");
const lines = raw.split("\n");
// A trailing newline produces one empty final element; keep it so the join is exact.
if (lines[lines.length - 1] === "") lines.pop();

/* Track dollar-quoted blocks ($tag$ ... $tag$) so a cut never lands inside a
   function body or a DO block. */
const stack = [];
const safeAfter = new Set();
lines.forEach((line, index) => {
  const tags = line.match(/\$[A-Za-z_]*\$/g) ?? [];
  for (const tag of tags) {
    if (stack.length && stack[stack.length - 1] === tag) stack.pop();
    else stack.push(tag);
  }
  const trimmed = line.trim();
  if (stack.length === 0 && trimmed.endsWith(";")) safeAfter.add(index);
});

const lgaStart = lines.findIndex((line) => line.startsWith("insert into public.lgas"));
const lgaEnd = lines.findIndex((line, index) => index > lgaStart && line.includes("on conflict (name, state_name) do nothing;"));
if (lgaStart < 0 || lgaEnd < 0) throw new Error("LGA seed statement not found");

const isSafe = (cut) =>
  cut > 0 &&
  cut < lines.length &&
  safeAfter.has(cut - 1) &&
  !(cut > lgaStart && cut <= lgaEnd);

const PART_COUNT = 5;
const cuts = [];
for (let part = 1; part < PART_COUNT; part += 1) {
  const target = Math.round((lines.length * part) / PART_COUNT);
  let cut = target;
  while (cut > 0 && !isSafe(cut)) cut -= 1;
  if (cut <= 0) throw new Error(`No safe cut near line ${target}`);
  if (cuts.length && cut <= cuts[cuts.length - 1]) throw new Error("Cuts are not increasing");
  cuts.push(cut);
}
cuts.push(lines.length);

mkdirSync(path.join(ROOT, ".schema-parts/out"), { recursive: true });
const parts = [];
let previous = 0;
cuts.forEach((cut, index) => {
  const body = `${lines.slice(previous, cut).join("\n")}\n`;
  const file = path.join(ROOT, `.schema-parts/out/part${index + 1}.sql`);
  writeFileSync(file, body);
  parts.push({ index: index + 1, file, body, start: previous + 1, end: cut });
  previous = cut;
});

const joined = parts.map((part) => part.body).join("");
const hash = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const sourceBody = `${lines.join("\n")}\n`;

if (joined !== sourceBody) throw new Error("Concatenated parts differ from the source");
if (joined.length !== raw.length) throw new Error("Length mismatch");

console.log(`source bytes=${raw.length} lines=${lines.length} sha256=${hash(raw)}`);
console.log(`parts   bytes=${joined.length} lines=${joined.split("\n").length - 1} sha256=${hash(joined)}`);
for (const part of parts) {
  console.log(`part ${part.index}: lines ${part.start}-${part.end} (${part.body.length} bytes)`);
}
console.log("SPLIT_OK");
