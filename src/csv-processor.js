// The one processing task of the platform: read campus energy readings and
// add them up per hour.
//
// Input (header required, column order free, extra columns ignored):
//   timestamp,building,meter_id,kwh
//   2026-11-20T08:15:00Z,Library,LIB-01,12.4
//
// Output: total kWh per hour ("2026-11-20 08:00"), the grand total and the
// peak hour. The hour is cut straight from the timestamp text (no time zone
// conversion), exactly like the Hadoop mapper in hadoop/, so both give the
// same totals.

export class CsvError extends Error {
  // A problem with the file itself. Retrying will not help, so the job fails at once.
  constructor(message) {
    super(message);
    this.name = "CsvError";
  }
}

const HOUR_PATTERN = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):\d{2}/;
const KWH_PATTERN = /^\d+(\.\d+)?$/;

export function hourKey(timestamp) {
  const match = HOUR_PATTERN.exec(timestamp ?? "");
  return match ? `${match[1]} ${match[2]}:00` : null;
}

export function parseKwh(text) {
  const value = (text ?? "").trim();
  return KWH_PATTERN.test(value) ? Number(value) : null;
}

const round = (value) => Math.round(value * 1000) / 1000;

export function summarizeEnergyCsv(text) {
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  if (lines.length === 0) throw new CsvError("The file is empty");

  const header = lines[0].split(",").map((name) => name.trim().toLowerCase());
  const timeIndex = header.indexOf("timestamp");
  const kwhIndex = header.indexOf("kwh");
  if (timeIndex < 0 || kwhIndex < 0) {
    throw new CsvError('The first line must name the columns, including "timestamp" and "kwh"');
  }

  const totals = new Map();
  let rowCount = 0;
  let skippedRows = 0;
  let totalKwh = 0;

  for (const line of lines.slice(1)) {
    const columns = line.split(",");
    const hour = hourKey(columns[timeIndex]?.trim());
    const kwh = parseKwh(columns[kwhIndex]);
    if (!hour || kwh === null) {
      skippedRows += 1;
      continue;
    }
    totals.set(hour, (totals.get(hour) ?? 0) + kwh);
    totalKwh += kwh;
    rowCount += 1;
  }

  if (rowCount === 0) throw new CsvError("No valid readings found in the file");

  const hourly = [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([hour, kwh]) => ({ hour, kwh: round(kwh) }));
  // First hour wins on a tie, so the result is always the same.
  const peak = hourly.reduce((best, entry) => (entry.kwh > best.kwh ? entry : best));

  return {
    rowCount,
    skippedRows,
    hourCount: hourly.length,
    totalKwh: round(totalKwh),
    peakHour: peak.hour,
    peakKwh: peak.kwh,
    hourly,
  };
}

export function hourlyToCsv(summary) {
  return ["hour,total_kwh", ...summary.hourly.map((entry) => `${entry.hour},${entry.kwh}`)].join("\n") + "\n";
}
