// Makes a realistic test file: 3 campus buildings, one reading every 15
// minutes for one day (288 rows). Usage is higher in the afternoon, so the
// peak hour lands around 14:00. The same seed always gives the same file.
//
//   node scripts/generate-sample.js samples/campus-energy-sample.csv [days]
import { writeFileSync } from "node:fs";

const [, , outFile = "samples/campus-energy-sample.csv", daysArg = "1"] = process.argv;
const days = Number(daysArg);

let seed = 531;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed / 2 ** 31;
};

const buildings = [
  { name: "Library", meter: "LIB-01", base: 8 },
  { name: "Hostel-A", meter: "HSA-01", base: 12 },
  { name: "Engineering-Block", meter: "ENG-01", base: 15 },
];

// Demand for each hour of the day (0-23), as a share of the building's base.
const shape = [
  0.35, 0.3, 0.3, 0.3, 0.32, 0.4, 0.55, 0.75, 0.95, 1.1, 1.2, 1.25, 1.3, 1.35, 1.45, 1.4, 1.3, 1.15, 1.05, 1.0,
  0.9, 0.75, 0.55, 0.45,
];

const lines = ["timestamp,building,meter_id,kwh"];
const start = Date.UTC(2026, 10, 20);
for (let day = 0; day < days; day += 1) {
  for (let quarter = 0; quarter < 96; quarter += 1) {
    const at = new Date(start + day * 86_400_000 + quarter * 900_000);
    const hour = at.getUTCHours();
    for (const building of buildings) {
      const kwh = (building.base * shape[hour] * (0.9 + random() * 0.2)) / 4;
      lines.push(`${at.toISOString().slice(0, 19)}Z,${building.name},${building.meter},${kwh.toFixed(3)}`);
    }
  }
}

writeFileSync(outFile, lines.join("\n") + "\n");
console.log(`Wrote ${lines.length - 1} readings to ${outFile}`);
