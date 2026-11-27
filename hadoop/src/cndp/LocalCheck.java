package cndp;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Map;
import java.util.TreeMap;

/**
 * Same map and reduce logic without Hadoop: a quick check on any computer
 * with Java. Prints the same "hour<TAB>kwh" lines as the MapReduce job.
 *
 *   javac -d hadoop/build hadoop/src/cndp/EnergyParsing.java hadoop/src/cndp/LocalCheck.java
 *   java -cp hadoop/build cndp.LocalCheck samples/campus-energy-sample.csv
 */
public class LocalCheck {
  public static void main(String[] args) throws IOException {
    Map<String, Double> totals = new TreeMap<>();
    for (String line : Files.readAllLines(Paths.get(args[0]), StandardCharsets.UTF_8)) {
      EnergyParsing.Reading reading = EnergyParsing.parseLine(line);
      if (reading != null) totals.merge(reading.hour, reading.kwh, Double::sum);
    }
    for (Map.Entry<String, Double> entry : totals.entrySet()) {
      System.out.println(entry.getKey() + "\t" + EnergyParsing.format(entry.getValue()));
    }
  }
}
