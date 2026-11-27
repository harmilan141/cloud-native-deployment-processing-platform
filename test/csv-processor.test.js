import assert from "node:assert/strict";
import { test } from "node:test";
import { CsvError, hourKey, hourlyToCsv, summarizeEnergyCsv } from "../src/csv-processor.js";

const CSV = `timestamp,building,meter_id,kwh
2026-11-20T08:00:00Z,Library,LIB-01,10
2026-11-20T08:45:00Z,Hostel-A,HSA-01,5.5
2026-11-20T09:15:00Z,Library,LIB-01,20.25
2026-11-20 09:30:00,Hostel-A,HSA-01,4
2026-11-20T10:00:00Z,Library,LIB-01,3
`;

test("adds readings up per hour and finds the peak hour", () => {
  const summary = summarizeEnergyCsv(CSV);
  assert.deepEqual(summary.hourly, [
    { hour: "2026-11-20 08:00", kwh: 15.5 },
    { hour: "2026-11-20 09:00", kwh: 24.25 },
    { hour: "2026-11-20 10:00", kwh: 3 },
  ]);
  assert.equal(summary.peakHour, "2026-11-20 09:00");
  assert.equal(summary.peakKwh, 24.25);
  assert.equal(summary.totalKwh, 42.75);
  assert.equal(summary.rowCount, 5);
  assert.equal(summary.skippedRows, 0);
});

test("skips rows with a bad timestamp or kWh value, and blank lines", () => {
  const summary = summarizeEnergyCsv(
    "timestamp,kwh\r\n2026-11-20T08:00:00Z,1\r\n\r\nyesterday,2\r\n2026-11-20T08:10:00Z,\r\n2026-11-20T08:20:00Z,-4\r\n2026-11-20T08:30:00Z,abc\r\n",
  );
  assert.equal(summary.rowCount, 1);
  assert.equal(summary.skippedRows, 4);
  assert.equal(summary.totalKwh, 1);
});

test("columns can be in any order", () => {
  const summary = summarizeEnergyCsv("kwh,timestamp\n2,2026-11-20T23:59:00Z\n");
  assert.equal(summary.peakHour, "2026-11-20 23:00");
});

test("the first hour wins a tie", () => {
  const summary = summarizeEnergyCsv("timestamp,kwh\n2026-11-20T01:00:00Z,5\n2026-11-20T02:00:00Z,5\n");
  assert.equal(summary.peakHour, "2026-11-20 01:00");
});

test("rejects files that cannot be processed", () => {
  assert.throws(() => summarizeEnergyCsv(""), CsvError);
  assert.throws(() => summarizeEnergyCsv("time,energy\n2026-11-20T01:00:00Z,5\n"), /timestamp/);
  assert.throws(() => summarizeEnergyCsv("timestamp,kwh\nbad,bad\n"), /No valid readings/);
});

test("hourKey cuts the hour from the timestamp text", () => {
  assert.equal(hourKey("2026-11-20T07:59:59Z"), "2026-11-20 07:00");
  assert.equal(hourKey("2026-11-20 07:00"), "2026-11-20 07:00");
  assert.equal(hourKey("20-11-2026 07:00"), null);
});

test("hourly totals as CSV", () => {
  assert.equal(hourlyToCsv(summarizeEnergyCsv(CSV)).split("\n")[1], "2026-11-20 08:00,15.5");
});
