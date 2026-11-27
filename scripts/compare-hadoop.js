// Compares the Hadoop MapReduce output with the platform worker's result.
//
//   node scripts/compare-hadoop.js <hadoop output (hour<TAB>kwh)> <worker result>
//
// <worker result> is the result JSON: a file, or the job's result link, e.g.
//   http://<server>/api/jobs/<job id>/result
// Exit code 0 when every hour matches (within 0.002 kWh for rounding).
import { readFileSync } from "node:fs";

const [, , hadoopFile, resultSource] = process.argv;
if (!hadoopFile || !resultSource) {
  console.error("Usage: node scripts/compare-hadoop.js <hadoop-output.tsv> <result.json | result URL>");
  process.exit(2);
}

const hadoop = new Map(
  readFileSync(hadoopFile, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const [hour, kwh] = line.split("\t");
      return [hour, Number(kwh)];
    }),
);

const result = /^https?:\/\//.test(resultSource)
  ? await (await fetch(resultSource)).json()
  : JSON.parse(readFileSync(resultSource, "utf8"));
const worker = new Map(result.hourly.map((entry) => [entry.hour, entry.kwh]));

const hours = [...new Set([...hadoop.keys(), ...worker.keys()])].sort();
let mismatches = 0;
console.log("hour               worker      hadoop      match");
for (const hour of hours) {
  const a = worker.get(hour);
  const b = hadoop.get(hour);
  const same = a !== undefined && b !== undefined && Math.abs(a - b) <= 0.002;
  if (!same) mismatches += 1;
  console.log(`${hour}   ${String(a ?? "-").padStart(9)}   ${String(b ?? "-").padStart(9)}   ${same ? "yes" : "NO"}`);
}

const hadoopPeak = [...hadoop.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
console.log(`\nPeak hour  worker: ${result.peakHour} (${result.peakKwh} kWh)   hadoop: ${hadoopPeak[0]} (${hadoopPeak[1]} kWh)`);
console.log(mismatches === 0 ? `All ${hours.length} hours match.` : `${mismatches} of ${hours.length} hours differ.`);
process.exit(mismatches === 0 && hadoopPeak[0] === result.peakHour ? 0 : 1);
