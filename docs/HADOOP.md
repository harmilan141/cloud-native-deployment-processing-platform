# Hadoop MapReduce on HDFS (UCS531)

The same CSV is processed a second way: a **Java MapReduce job** reading from **HDFS**. Its hourly totals are then compared with the platform worker's result. This is kept apart from the live upload flow.

```text
CSV in HDFS ──► map: line → ("2026-11-20 14:00", 3.21)
            ──► combine: partial sums on each mapper
            ──► reduce: total per hour → "2026-11-20 14:00<TAB>51.850"  (HDFS /energy/output)
```

| File | Role |
| --- | --- |
| `hadoop/src/cndp/EnergyHourly.java` | Mapper, combiner, reducer and job setup |
| `hadoop/src/cndp/EnergyParsing.java` | Line parsing, the same rules as `src/csv-processor.js` |
| `hadoop/src/cndp/LocalCheck.java` | The same computation without Hadoop, for a quick check |
| `hadoop/run-hadoop.sh` | Installs Java 11 and Hadoop, starts single-node HDFS, runs the job |
| `scripts/compare-hadoop.js` | Compares Hadoop's output with the worker's result |

## 1. Launch an instance from your AMI

Create the AMI first ([AWS-SETUP.md](AWS-SETUP.md), step 6). Then go to **EC2 → AMIs →** your `cndp-configured-…` image **→ Launch instance from AMI**:

- Instance type **t3.small** or larger: Hadoop needs more memory than the 1 GiB of a t3.micro.
- IAM instance profile: the stack's instance profile (its name contains `cndp-InstanceProfile`), so Session Manager works.
- No key pair, and no inbound rules are needed.
- **Advanced details → User data**, paste:

  ```bash
  #!/bin/bash
  systemctl disable --now docker.socket docker.service
  ```

  This matters. The AMI contains the platform, so without this the copy starts its own workers. They would take jobs from the **same SQS queue** and record them in the copy's database, and those jobs would never complete on the real jobs page. Hadoop does not need Docker. Don't upload jobs during the minute the copy boots.

Connect with **Session Manager** and check that `sudo docker ps` says it cannot connect, which means Docker is off.

## 2. Run the job

```bash
sudo su - ec2-user
sudo dnf install -y git
git clone https://github.com/harmilan141/cloud-native-deployment-processing-platform.git
cd cloud-native-deployment-processing-platform
bash hadoop/run-hadoop.sh samples/campus-energy-sample.csv
```

The first run downloads Hadoop 3.4.1 (about 1 GB) and installs Java 11, which takes 3-5 minutes. It prints the MapReduce counters (`readings=288`), the hourly totals read back from `hdfs:///energy/output`, and the peak hour. Show HDFS for the viva:

```bash
export PATH=/opt/hadoop/bin:$PATH
hdfs dfs -ls /energy/input /energy/output
hdfs dfs -cat /energy/output/part-r-00000 | head
```

## 3. Compare with the platform

Upload the **same file** on the jobs page and copy its job id. Then, on any computer with Node.js and this repository (copy `hadoop/output/hadoop-hourly.tsv` there, or install Node on the Hadoop instance with `sudo dnf install -y nodejs`):

```bash
node scripts/compare-hadoop.js hadoop/output/hadoop-hourly.tsv http://<server>/api/jobs/<job id>/result
```

```text
hour               worker      hadoop      match
2026-11-20 00:00     12.582      12.582   yes
…
Peak hour  worker: 2026-11-20 14:00 (51.85 kWh)   hadoop: 2026-11-20 14:00 (51.85 kWh)
All 24 hours match.
```

## Quick check without Hadoop

Any computer with a JDK:

```bash
javac -d hadoop/build hadoop/src/cndp/EnergyParsing.java hadoop/src/cndp/LocalCheck.java
java -cp hadoop/build cndp.LocalCheck samples/campus-energy-sample.csv > hadoop-local.tsv
```

## Notes

- The job uses the fixed column order `timestamp,building,meter_id,kwh` (the sample's format). The worker finds columns by header name.
- The MapReduce job runs with Hadoop's local job runner, reading from and writing to HDFS. Running it on YARN only needs `mapreduce.framework.name=yarn` and the ResourceManager and NodeManager started. The code stays the same.
- Stop HDFS: `hdfs --daemon stop datanode && hdfs --daemon stop namenode`. Terminate the instance when you are done.
