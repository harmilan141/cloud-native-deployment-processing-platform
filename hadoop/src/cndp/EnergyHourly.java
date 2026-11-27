package cndp;

import java.io.IOException;
import org.apache.hadoop.conf.Configuration;
import org.apache.hadoop.fs.Path;
import org.apache.hadoop.io.DoubleWritable;
import org.apache.hadoop.io.LongWritable;
import org.apache.hadoop.io.Text;
import org.apache.hadoop.mapreduce.Job;
import org.apache.hadoop.mapreduce.Mapper;
import org.apache.hadoop.mapreduce.Reducer;
import org.apache.hadoop.mapreduce.lib.input.FileInputFormat;
import org.apache.hadoop.mapreduce.lib.output.FileOutputFormat;

/**
 * Hourly kWh totals with MapReduce, for comparison with the platform's worker.
 *
 *   map:     one CSV line            -> ("2026-11-20 14:00", 3.21)
 *   combine: partial sums per mapper -> ("2026-11-20 14:00", 51.0)
 *   reduce:  total per hour          -> "2026-11-20 14:00<TAB>51.850"
 *
 * Usage: hadoop jar energy-hourly.jar cndp.EnergyHourly <hdfs input dir> <hdfs output dir>
 */
public class EnergyHourly {

  public static class HourMapper extends Mapper<LongWritable, Text, Text, DoubleWritable> {
    private final Text hour = new Text();
    private final DoubleWritable kwh = new DoubleWritable();

    @Override
    protected void map(LongWritable offset, Text line, Context context) throws IOException, InterruptedException {
      EnergyParsing.Reading reading = EnergyParsing.parseLine(line.toString());
      if (reading == null) {
        context.getCounter("energy", "skipped lines").increment(1);
        return;
      }
      hour.set(reading.hour);
      kwh.set(reading.kwh);
      context.write(hour, kwh);
      context.getCounter("energy", "readings").increment(1);
    }
  }

  /** Adds up values on each mapper before they cross the network. */
  public static class SumCombiner extends Reducer<Text, DoubleWritable, Text, DoubleWritable> {
    private final DoubleWritable sum = new DoubleWritable();

    @Override
    protected void reduce(Text hour, Iterable<DoubleWritable> values, Context context)
        throws IOException, InterruptedException {
      double total = 0;
      for (DoubleWritable value : values) total += value.get();
      sum.set(total);
      context.write(hour, sum);
    }
  }

  /** Final total per hour, written with three decimals. */
  public static class SumReducer extends Reducer<Text, DoubleWritable, Text, Text> {
    private final Text out = new Text();

    @Override
    protected void reduce(Text hour, Iterable<DoubleWritable> values, Context context)
        throws IOException, InterruptedException {
      double total = 0;
      for (DoubleWritable value : values) total += value.get();
      out.set(EnergyParsing.format(total));
      context.write(hour, out);
    }
  }

  public static void main(String[] args) throws Exception {
    if (args.length != 2) {
      System.err.println("Usage: EnergyHourly <input path> <output path>");
      System.exit(2);
    }
    Job job = Job.getInstance(new Configuration(), "campus energy hourly totals");
    job.setJarByClass(EnergyHourly.class);
    job.setMapperClass(HourMapper.class);
    job.setCombinerClass(SumCombiner.class);
    job.setReducerClass(SumReducer.class);
    job.setMapOutputKeyClass(Text.class);
    job.setMapOutputValueClass(DoubleWritable.class);
    job.setOutputKeyClass(Text.class);
    job.setOutputValueClass(Text.class);
    FileInputFormat.addInputPath(job, new Path(args[0]));
    FileOutputFormat.setOutputPath(job, new Path(args[1]));
    System.exit(job.waitForCompletion(true) ? 0 : 1);
  }
}
