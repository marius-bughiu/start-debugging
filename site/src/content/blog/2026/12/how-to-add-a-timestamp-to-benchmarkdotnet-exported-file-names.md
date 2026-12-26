---
title: "How to add a timestamp to BenchmarkDotNet exported HTML and CSV file names"
description: "BenchmarkDotNet overwrites StringBench-report.html on every run. DontOverwriteResults dates the folder, not the file. To date the file name itself, override FileNameSuffix in 0.15.8 or call WithTitle in the 0.16 previews. Every option was run twice, with the exact files listed, including a JoinSummary change in 0.16 that starts overwriting reports."
pubDate: 2026-12-26
template: how-to
tags:
  - "dotnet"
  - "csharp"
  - "benchmarkdotnet"
  - "performance"
  - "how-to"
---

**Short answer:** if you only want to stop losing old results, add `.WithOptions(ConfigOptions.DontOverwriteResults)` or pass `--noOverwrite`. BenchmarkDotNet then writes each run to its own dated folder, such as `BenchmarkDotNet.Artifacts/20261226-230657/`, but the files inside keep their fixed names. If the timestamp has to be in the file name, on the stable 0.15.8 you derive from `HtmlExporter` and `CsvExporter` and override `FileNameSuffix`, which gives you `StringBench-report_20261226_230741.html`. In the 0.16.0 previews there is a one-liner, `.WithTitle($"Benchmark_{stamp}")`, which gives you `Benchmark_20261226_230907-report.html`.

I ran each option twice on BenchmarkDotNet 0.15.8, and the main ones again on 0.16.0-preview.2, then listed what was on disk. All runs used .NET 10.0.10 on macOS 27 (Apple M4). One result matters if you plan to upgrade: `JoinSummary` puts a timestamp in the file name on 0.15.8 and no longer does on 0.16.0-preview.2.

## Why every run replaces the last one

The file name is assembled in [`ExporterBase`](https://github.com/dotnet/BenchmarkDotNet/blob/v0.15.8/src/BenchmarkDotNet/Exporters/ExporterBase.cs), the base class of the HTML, CSV, Markdown and JSON exporters. In 0.15.8 it is one interpolated string:

```csharp
// BenchmarkDotNet 0.15.8, ExporterBase.GetArtifactFullName
return $"{Path.Combine(summary.ResultsDirectoryPath, fileName)}-{FileCaption}{FileNameSuffix}.{FileExtension}";
```

For a summary that covers a single benchmark class, `fileName` is the type name. `FileCaption` is `report` and `FileNameSuffix` is empty by default. Nothing in there changes between runs, so the second run deletes the first file and writes a new one. Two default runs leave this behind:

```text
BenchmarkDotNet.Artifacts/
  StringBench-20261226-230649.log
  StringBench-20261226-230653.log
  results/StringBench-report-github.md
  results/StringBench-report.csv
  results/StringBench-report.html
```

The `.log` files are dated, so there are two of them. The reports are not, so there is only one set. That is the whole problem, and it also shows the three places you can put a date: the directory, the suffix, or the base name.

## Which option changes what

| Option | Works on | Where the date goes | Covers every exporter |
| --- | --- | --- | --- |
| `ConfigOptions.DontOverwriteResults` | 0.15.8, 0.16 preview | results folder | yes |
| `WithArtifactsPath(...)` with a date | 0.15.8, 0.16 preview | root folder, logs included | yes |
| `FileNameSuffix` override | 0.15.8, 0.16 preview | end of the file name | only the exporters you replace |
| `WithTitle(...)` with a date | 0.16 preview only | start of the file name | yes |

## The benchmark project used for the runs

Compute the stamp once, at the top of the program, and reuse it. That way the HTML and CSV from one run always share the same value.

```csharp
// .NET 10, C# 14, BenchmarkDotNet 0.15.8
using System.Globalization;
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Configs;
using BenchmarkDotNet.Jobs;
using BenchmarkDotNet.Running;

var stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss", CultureInfo.InvariantCulture);

var config = ManualConfig.Create(DefaultConfig.Instance)
    .AddJob(Job.Dry); // one iteration: enough to test file output, useless for timing

BenchmarkRunner.Run<StringBench>(config);

public class StringBench
{
    [Benchmark]
    public string Concat() => string.Concat("a", DateTime.Now.Ticks);
}
```

`Job.Dry` keeps the experiment to a few seconds. Remove it before you measure anything.

## Step by step: pick the option that matches your need

1. **Keep a history with no extra code.** Turn on `DontOverwriteResults`:

   ```csharp
   // BenchmarkDotNet 0.15.8
   config.WithOptions(ConfigOptions.DontOverwriteResults);
   ```

   After two runs:

   ```text
   BenchmarkDotNet.Artifacts/
     StringBench-20261226-230657.log
     StringBench-20261226-230700.log
     20261226-230657/StringBench-report-github.md
     20261226-230657/StringBench-report.csv
     20261226-230657/StringBench-report.html
     20261226-230700/StringBench-report-github.md
     20261226-230700/StringBench-report.csv
     20261226-230700/StringBench-report.html
   ```

   The dated folder replaces `results`. If your entry point uses `BenchmarkSwitcher` and forwards `args`, the command-line form does the same thing without touching the code:

   ```bash
   dotnet run -c Release -- --filter '*' --noOverwrite
   ```

2. **Keep the log and the reports of a run together.** Set a dated artifacts path instead:

   ```csharp
   // BenchmarkDotNet 0.15.8
   config.WithArtifactsPath(Path.Combine("BenchmarkDotNet.Artifacts", stamp));
   ```

   Now each run is one self-contained folder, which is easier to zip or upload from CI. You also control the format of the date, which `DontOverwriteResults` hardcodes to `yyyyMMdd-HHmmss`:

   ```text
   BenchmarkDotNet.Artifacts/
     20261226_230704/StringBench-20261226-230704.log
     20261226_230704/results/StringBench-report-github.md
     20261226_230704/results/StringBench-report.csv
     20261226_230704/results/StringBench-report.html
     20261226_230708/...
   ```

   The command-line equivalent is `--artifacts <path>`. A fixed path there does not help by itself: two runs with `--artifacts hist/run1` still left one set of reports.

3. **Put the timestamp in the file name on 0.15.8.** `FileNameSuffix` is `protected virtual`, so a two-line subclass is enough:

   ```csharp
   // .NET 10, C# 14, BenchmarkDotNet 0.15.8
   using BenchmarkDotNet.Exporters;
   using BenchmarkDotNet.Exporters.Csv;

   public sealed class StampedHtmlExporter(string stamp) : HtmlExporter
   {
       protected override string FileNameSuffix => $"_{stamp}";
   }

   public sealed class StampedCsvExporter(string stamp) : CsvExporter(CsvSeparator.CurrentCulture)
   {
       protected override string FileNameSuffix => $"_{stamp}";
   }
   ```

   JSON needs no subclass, because `JsonExporter.Custom` already takes a suffix (as does the XML exporter):

   ```csharp
   // BenchmarkDotNet 0.15.8, using BenchmarkDotNet.Exporters.Json
   config.AddExporter(
       new StampedHtmlExporter(stamp),
       new StampedCsvExporter(stamp),
       JsonExporter.Custom($"_{stamp}", indentJson: true, excludeMeasurements: true));
   ```

4. **Put the timestamp in the file name on 0.16.** Set the title:

   ```csharp
   // BenchmarkDotNet 0.16.0-preview.2
   config.WithTitle($"Benchmark_{stamp}");
   ```

   Every exporter picks it up, including the default Markdown one:

   ```text
   results/Benchmark_20261226_230907-report-github.md
   results/Benchmark_20261226_230907-report.csv
   results/Benchmark_20261226_230907-report.html
   ```

## Why the undated files are still there after adding a custom exporter

This is the surprise with step 3. `ManualConfig.Create(DefaultConfig.Instance)` starts from the default exporters (CSV, HTML and GitHub Markdown), and `AddExporter` adds to them. It does not replace them. One run with the stamped exporters added on top produced six reports, not three:

```text
results/StringBench-report-github.md
results/StringBench-report.csv
results/StringBench-report.html
results/StringBench-report_20261226_230734.csv
results/StringBench-report_20261226_230734.html
results/StringBench-report_20261226_230734.json
```

You may like that: the undated files act as "latest" and the dated ones are the history. If you don't, start from an empty config and copy over only what you need:

```csharp
// .NET 10, C# 14, BenchmarkDotNet 0.15.8
var config = ManualConfig.CreateEmpty()
    .AddJob(Job.Dry)
    .AddLogger(DefaultConfig.Instance.GetLoggers().ToArray())
    .AddColumnProvider(DefaultConfig.Instance.GetColumnProviders().ToArray())
    .AddExporter(
        new StampedHtmlExporter(stamp),
        new StampedCsvExporter(stamp),
        JsonExporter.Custom($"_{stamp}", indentJson: true, excludeMeasurements: true));
```

With that config, two runs left exactly six reports, three per run, all dated. Don't skip the logger and column provider lines: an empty config really is empty, so without them you get no console output and no columns in the table. The default analysers and validators are not copied here either, so add `DefaultConfig.Instance.GetAnalysers()` and `GetValidators()` if you rely on their warnings.

## JoinSummary dates your files on 0.15.8, then stops on 0.16

`ConfigOptions.JoinSummary` merges all benchmark classes into one report. On 0.15.8, with two benchmark classes, the joined report gets a timestamp without you asking for it:

```text
results/BenchmarkRun-joined-2026-12-26-23-07-14-report.csv
results/BenchmarkRun-joined-2026-12-26-23-07-14-report.html
results/BenchmarkRun-joined-2026-12-26-23-07-18-report.csv
results/BenchmarkRun-joined-2026-12-26-23-07-18-report.html
```

There is a catch even there. The same option with only **one** benchmark class wrote plain `StringBench-report.html` and overwrote it on the second run, because `ExporterBase` prefers the type name whenever the summary contains a single type. So `JoinSummary` never was a dependable way to keep history.

On 0.16.0-preview.2 the date is gone in the two-class case too. After two runs there was one set of files:

```text
results/BenchmarkRun-joined-report-github.md
results/BenchmarkRun-joined-report.csv
results/BenchmarkRun-joined-report.html
```

The source agrees: [`TitleHelper`](https://github.com/dotnet/BenchmarkDotNet/blob/v0.16.0-preview.2/src/BenchmarkDotNet/Helpers/TitleHelper.cs) in that tag defines the joined title as the constant `BenchmarkRun-joined`. If you have a job that relies on the old names piling up, or a script that globs `BenchmarkRun-joined-*-report.csv`, set the title yourself when you upgrade:

```csharp
// BenchmarkDotNet 0.16.0-preview.2
config
    .WithTitle($"Benchmark_{stamp}")
    .WithOptions(ConfigOptions.JoinSummary);
```

That produced `Benchmark_20261226_230907-report.html` on the first run and `Benchmark_20261226_230913-report.html` on the second. This is a preview, so check the behaviour again when 0.16.0 is final.

Without `JoinSummary`, a run over several classes appends the type name to your title so the reports don't collide: `Benchmark_20261226_230919-StringBench-report.html` and `Benchmark_20261226_230919-OtherBench-report.html`.

## Date formats that make the report vanish

The suffix goes into the path as is, with no escaping. I used `dd/MM/yyyy` as the suffix format to see what happens. The slashes became directory separators, and the console showed:

```text
System.IO.DirectoryNotFoundException: Could not find a part of the path
'.../BenchmarkDotNet.Artifacts/results/StringBench-report_26/12/2026.html'.
```

The process still exited with code 0. BenchmarkDotNet catches exceptions from each exporter, logs them and carries on, so a CI job stays green while the file is missing. Two rules avoid it:

- **Use digits, `-` and `_` only.** `yyyyMMdd_HHmmss` sorts chronologically and is valid on every OS. Anything with a `:` in it, such as `ToLongTimeString()` in many cultures, is not allowed in Windows file names. That probably explains the report on Stack Overflow that this format "has not worked".
- **Pass `CultureInfo.InvariantCulture`.** A custom format string still uses the culture's calendar, so the year can differ on a machine set to, say, Thai.

If the reports feed another tool, make the job fail when the expected file does not exist instead of trusting the exit code.

## Details that are easy to miss

- **Timestamps have one-second resolution.** `DontOverwriteResults` uses `yyyyMMdd-HHmmss`. Two processes started in the same second against the same artifacts folder would share a directory. Add a commit hash or build number to your own stamp if you run in parallel.
- **Each `BenchmarkRunner.Run` call computes its own folder.** With `DontOverwriteResults`, one call over two classes put both reports in one dated folder. Several separate `Run` calls in one program each take the current time, so they normally end up in separate folders. Pass the types together, `BenchmarkRunner.Run(new[] { typeof(A), typeof(B) }, config)`, or use a dated `WithArtifactsPath`.
- **`[HtmlExporter]` and `[CsvExporter]` attributes add the stock exporters.** Leave them off the class if you want only the dated versions.
- **The `RPlotExporter` reads the default measurements CSV.** It looks up `CsvMeasurementsExporter.Default` by its undated name, so don't swap that one for a stamped subclass if you generate plots. A dated folder is the safer choice there.
- **Nothing cleans up old results.** Add `BenchmarkDotNet.Artifacts/` to `.gitignore` and prune it now and then.

## Which one I would pick

For most projects, `DontOverwriteResults` is the right answer: one line, covers every exporter, and works on both versions. Use the `FileNameSuffix` subclass when files from different runs have to live in one flat folder, for example for a script that compares CSVs. Once 0.16 is stable, replace the subclasses with `WithTitle`.

### Read next

- [Activator.CreateInstance vs new T() vs compiled expressions](/2026/12/fastest-way-to-create-an-instance-from-a-type-in-csharp/), a BenchmarkDotNet comparison with allocations
- [StringBuilder vs string interpolation in .NET 11](/2026/05/stringbuilder-vs-string-interpolation-in-dotnet-11/)
- [How to profile a .NET app with dotnet-trace](/2026/04/how-to-profile-a-dotnet-app-with-dotnet-trace-and-read-the-output/), for when a benchmark says something is slow but not why
- [How to read a large CSV in .NET 11 without running out of memory](/2026/04/how-to-read-a-large-csv-in-dotnet-11-without-running-out-of-memory/)

## Sources

- [BenchmarkDotNet config options](https://benchmarkdotnet.org/articles/configs/configoptions.html), [exporters](https://benchmarkdotnet.org/articles/configs/exporters.html) and [console arguments](https://benchmarkdotnet.org/articles/guides/console-args.html)
- [`BenchmarkRunnerClean.cs` at v0.15.8](https://github.com/dotnet/BenchmarkDotNet/blob/v0.15.8/src/BenchmarkDotNet/Running/BenchmarkRunnerClean.cs), where the results folder name is chosen
- [dotnet/BenchmarkDotNet#3214](https://github.com/dotnet/BenchmarkDotNet/pull/3214), which added the configurable title
- [dotnet/BenchmarkDotNet#1074](https://github.com/dotnet/BenchmarkDotNet/issues/1074), the original request for unique result names
- [How to add timestamp to BenchmarkDotNet exported file names](https://stackoverflow.com/questions/79941696) (Stack Overflow), whose accepted answer by Guru Stron shows the option and the suffix override
