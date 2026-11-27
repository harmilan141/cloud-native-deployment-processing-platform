#!/usr/bin/env bash
# Runs the MapReduce job on a single-node HDFS, on an Amazon Linux 2023
# instance (for example one launched from your saved AMI; t3.small or larger).
# Separate from the live upload flow: it only reads the same CSV.
#
#   git clone https://github.com/harmilan141/cloud-native-deployment-processing-platform.git
#   cd cloud-native-deployment-processing-platform
#   bash hadoop/run-hadoop.sh samples/campus-energy-sample.csv
#
# First run: installs Java 11 and Hadoop into /opt/hadoop (a few minutes).
# Result: hadoop/output/hadoop-hourly.tsv, and the peak hour printed at the end.
set -euo pipefail

INPUT="${1:-samples/campus-energy-sample.csv}"
HADOOP_VERSION="${HADOOP_VERSION:-3.4.1}"
export HADOOP_HOME="${HADOOP_HOME:-/opt/hadoop}"
HDFS_DATA="${HDFS_DATA:-/var/tmp/hdfs}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ME="$(id -un)"

# 1. Java 11 (Hadoop 3.4 runs on Java 8 or 11)
if ! command -v javac >/dev/null; then
  sudo dnf install -y java-11-amazon-corretto-devel
fi
export JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")"

# 2. Hadoop
if [ ! -x "$HADOOP_HOME/bin/hadoop" ]; then
  echo "Downloading Hadoop $HADOOP_VERSION"
  curl -fSL "https://archive.apache.org/dist/hadoop/common/hadoop-$HADOOP_VERSION/hadoop-$HADOOP_VERSION.tar.gz" -o /tmp/hadoop.tgz
  sudo mkdir -p "$HADOOP_HOME"
  sudo tar -xzf /tmp/hadoop.tgz -C "$HADOOP_HOME" --strip-components 1
  sudo chown -R "$ME" "$HADOOP_HOME"
  rm /tmp/hadoop.tgz
fi
export PATH="$HADOOP_HOME/bin:$HADOOP_HOME/sbin:$PATH"

# 3. Single-node HDFS settings
CONF="$HADOOP_HOME/etc/hadoop"
grep -q "^export JAVA_HOME=" "$CONF/hadoop-env.sh" || echo "export JAVA_HOME=$JAVA_HOME" >> "$CONF/hadoop-env.sh"
cat > "$CONF/core-site.xml" <<XML
<configuration>
  <property><name>fs.defaultFS</name><value>hdfs://localhost:9000</value></property>
</configuration>
XML
cat > "$CONF/hdfs-site.xml" <<XML
<configuration>
  <property><name>dfs.replication</name><value>1</value></property>
  <property><name>dfs.namenode.name.dir</name><value>file://$HDFS_DATA/name</value></property>
  <property><name>dfs.datanode.data.dir</name><value>file://$HDFS_DATA/data</value></property>
</configuration>
XML

# 4. Start HDFS (NameNode + DataNode). Formatting happens only once.
sudo mkdir -p "$HDFS_DATA" && sudo chown "$ME" "$HDFS_DATA"
if [ ! -d "$HDFS_DATA/name/current" ]; then
  hdfs namenode -format -nonInteractive
fi
jps | grep -q " NameNode$" || hdfs --daemon start namenode
jps | grep -q " DataNode$" || hdfs --daemon start datanode
hdfs dfsadmin -safemode wait

# 5. Compile the job
rm -rf "$HERE/build" && mkdir -p "$HERE/build/classes" "$HERE/output"
javac --release 11 -cp "$(hadoop classpath)" -d "$HERE/build/classes" "$HERE"/src/cndp/*.java
jar cf "$HERE/build/energy-hourly.jar" -C "$HERE/build/classes" .

# 6. Put the CSV into HDFS and run MapReduce
hdfs dfs -mkdir -p /energy/input
hdfs dfs -put -f "$INPUT" /energy/input/readings.csv
hdfs dfs -rm -r -f -skipTrash /energy/output >/dev/null
hadoop jar "$HERE/build/energy-hourly.jar" cndp.EnergyHourly /energy/input /energy/output

# 7. Read the result back from HDFS
hdfs dfs -cat '/energy/output/part-r-*' > "$HERE/output/hadoop-hourly.tsv"
echo
echo "Hourly totals (from HDFS /energy/output):"
cat "$HERE/output/hadoop-hourly.tsv"
echo
echo -n "Peak hour: "
sort -t$'\t' -k2,2 -gr "$HERE/output/hadoop-hourly.tsv" | head -1
echo
echo "Compare with the platform's result for the same file:"
echo "  node scripts/compare-hadoop.js hadoop/output/hadoop-hourly.tsv http://<server>/api/jobs/<job id>/result"
