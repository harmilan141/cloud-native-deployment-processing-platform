package cndp;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The same rules as src/csv-processor.js in the Node.js worker, so Hadoop and
 * the worker produce the same hourly totals.
 *
 * Line format: timestamp,building,meter_id,kwh  (the header line is skipped)
 * The hour is cut from the timestamp text: "2026-11-20T08:15:00Z" -> "2026-11-20 08:00".
 */
public final class EnergyParsing {
  public static final int TIMESTAMP_COLUMN = 0;
  public static final int KWH_COLUMN = 3;

  private static final Pattern HOUR = Pattern.compile("^(\\d{4}-\\d{2}-\\d{2})[T ](\\d{2}):\\d{2}");
  private static final Pattern KWH = Pattern.compile("^\\d+(\\.\\d+)?$");

  private EnergyParsing() {}

  /** One valid reading: the hour it belongs to and its kWh. */
  public static final class Reading {
    public final String hour;
    public final double kwh;

    Reading(String hour, double kwh) {
      this.hour = hour;
      this.kwh = kwh;
    }
  }

  public static String hourKey(String timestamp) {
    Matcher match = HOUR.matcher(timestamp == null ? "" : timestamp);
    return match.find() ? match.group(1) + " " + match.group(2) + ":00" : null;
  }

  /** Returns null for the header, blank lines and invalid rows (the worker skips them too). */
  public static Reading parseLine(String line) {
    if (line == null) return null;
    String[] columns = line.split(",", -1);
    if (columns.length <= KWH_COLUMN) return null;
    String hour = hourKey(columns[TIMESTAMP_COLUMN].trim());
    String kwh = columns[KWH_COLUMN].trim();
    if (hour == null || !KWH.matcher(kwh).matches()) return null;
    return new Reading(hour, Double.parseDouble(kwh));
  }

  /** Three decimals, like the worker's result. */
  public static String format(double kwh) {
    return String.format(java.util.Locale.ROOT, "%.3f", kwh);
  }
}
