# Records the text that rekordbox shows on screen, through the accessibility
# interface of Windows that screen readers use. It only reads. It does not click,
# type, focus or open a window, touch any file of rekordbox, or go online.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File record-rekordbox.ps1 -Seconds 120 -Out <folder>
#
# Rows of lists, trees and tables are cut to the first two, so the recording holds
# the decks and the mixer, not the music library.
param(
  [int]$Seconds = 60,
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Windows.Automation;

public static class Recorder
{
    static readonly AutomationProperty[] Full = {
        AutomationElement.NameProperty, AutomationElement.ControlTypeProperty,
        AutomationElement.AutomationIdProperty, AutomationElement.ClassNameProperty,
        AutomationElement.HelpTextProperty, AutomationElement.BoundingRectangleProperty,
        AutomationElement.IsOffscreenProperty, ValuePattern.ValueProperty,
        RangeValuePattern.ValueProperty, RangeValuePattern.MinimumProperty,
        RangeValuePattern.MaximumProperty, TogglePattern.ToggleStateProperty,
    };
    static readonly AutomationProperty[] Small = {
        AutomationElement.NameProperty, AutomationElement.ControlTypeProperty,
        AutomationElement.BoundingRectangleProperty,
    };

    static CacheRequest Request(AutomationProperty[] properties, TreeScope scope, bool references)
    {
        CacheRequest request = new CacheRequest();
        request.TreeScope = scope;
        request.TreeFilter = Automation.RawViewCondition;
        request.AutomationElementMode = references ? AutomationElementMode.Full : AutomationElementMode.None;
        foreach (AutomationProperty property in properties) request.Add(property);
        return request;
    }

    static string Quote(object value)
    {
        if (value == null || value == AutomationElement.NotSupported) return "null";
        if (value is bool) return (bool)value ? "true" : "false";
        if (value is double) {
            double number = (double)value;
            if (double.IsNaN(number) || double.IsInfinity(number)) return "null";
            return number.ToString("R", CultureInfo.InvariantCulture);
        }
        StringBuilder text = new StringBuilder("\"");
        string all = value.ToString();
        if (all.Length > 300) all = all.Substring(0, 300);
        foreach (char c in all) {
            if (c == '"' || c == '\\') text.Append('\\').Append(c);
            else if (c < 32 || c > 126) text.Append("\\u").Append(((int)c).ToString("x4"));
            else text.Append(c);
        }
        return text.Append('"').ToString();
    }

    static object Get(AutomationElement element, AutomationProperty property)
    {
        try { return element.GetCachedPropertyValue(property, true); } catch { return null; }
    }

    static bool IsRow(ControlType type)
    {
        return type == ControlType.ListItem || type == ControlType.TreeItem
            || type == ControlType.DataItem;
    }

    static void Write(AutomationElement element, int depth, StringBuilder output, ref int count, ref int skipped)
    {
        count++;
        ControlType type = Get(element, AutomationElement.ControlTypeProperty) as ControlType;
        object box = Get(element, AutomationElement.BoundingRectangleProperty);
        string place = "null";
        if (box is System.Windows.Rect) {
            System.Windows.Rect r = (System.Windows.Rect)box;
            if (!r.IsEmpty) place = "[" + (int)r.X + "," + (int)r.Y + "," + (int)r.Width + "," + (int)r.Height + "]";
        }
        output.Append("{\"d\":").Append(depth)
            .Append(",\"type\":").Append(Quote(type == null ? null : type.ProgrammaticName.Replace("ControlType.", "")))
            .Append(",\"name\":").Append(Quote(Get(element, AutomationElement.NameProperty)))
            .Append(",\"value\":").Append(Quote(Get(element, ValuePattern.ValueProperty)))
            .Append(",\"range\":[").Append(Quote(Get(element, RangeValuePattern.ValueProperty)))
            .Append(",").Append(Quote(Get(element, RangeValuePattern.MinimumProperty)))
            .Append(",").Append(Quote(Get(element, RangeValuePattern.MaximumProperty))).Append("]")
            .Append(",\"toggle\":").Append(Quote(Get(element, TogglePattern.ToggleStateProperty)))
            .Append(",\"id\":").Append(Quote(Get(element, AutomationElement.AutomationIdProperty)))
            .Append(",\"class\":").Append(Quote(Get(element, AutomationElement.ClassNameProperty)))
            .Append(",\"help\":").Append(Quote(Get(element, AutomationElement.HelpTextProperty)))
            .Append(",\"off\":").Append(Quote(Get(element, AutomationElement.IsOffscreenProperty)))
            .Append(",\"box\":").Append(place).Append("}\n");
        int rows = 0;
        foreach (AutomationElement child in element.CachedChildren) {
            ControlType kind = Get(child, AutomationElement.ControlTypeProperty) as ControlType;
            if (IsRow(kind) && ++rows > 2) { skipped++; continue; }
            Write(child, depth + 1, output, ref count, ref skipped);
        }
    }

    public static AutomationElement[] Windows(int process)
    {
        AutomationElementCollection found = AutomationElement.RootElement.FindAll(
            TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, process));
        AutomationElement[] windows = new AutomationElement[found.Count];
        found.CopyTo(windows, 0);
        return windows;
    }

    public static string Dump(AutomationElement window, out double milliseconds, out int count, out int skipped)
    {
        Stopwatch watch = Stopwatch.StartNew();
        AutomationElement tree = window.GetUpdatedCache(Request(Full, TreeScope.Element | TreeScope.Subtree, false));
        milliseconds = watch.Elapsed.TotalMilliseconds;
        StringBuilder output = new StringBuilder();
        count = 0; skipped = 0;
        Write(tree, 0, output, ref count, ref skipped);
        return output.ToString();
    }

    // How long rekordbox is kept busy by cheaper ways to read.
    public static string Timings(AutomationElement window)
    {
        StringBuilder output = new StringBuilder();
        CultureInfo plain = CultureInfo.InvariantCulture;
        Stopwatch watch = Stopwatch.StartNew();
        window.GetUpdatedCache(Request(Small, TreeScope.Element | TreeScope.Subtree, false));
        output.Append("whole tree, three properties: ").Append(watch.Elapsed.TotalMilliseconds.ToString("F1", plain)).Append(" ms\n");

        AutomationElementCollection texts;
        watch.Restart();
        using (Request(Small, TreeScope.Element, true).Activate()) {
            texts = window.FindAll(TreeScope.Descendants,
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text));
        }
        output.Append("find ").Append(texts.Count).Append(" texts: ").Append(watch.Elapsed.TotalMilliseconds.ToString("F1", plain)).Append(" ms\n");

        CacheRequest one = Request(new AutomationProperty[] { AutomationElement.NameProperty }, TreeScope.Element, false);
        int asked = Math.Min(40, texts.Count);
        watch.Restart();
        for (int i = 0; i < asked; i++) {
            try { texts[i].GetUpdatedCache(one); } catch (ElementNotAvailableException) { }
        }
        output.Append("refresh ").Append(asked).Append(" known texts one by one: ").Append(watch.Elapsed.TotalMilliseconds.ToString("F1", plain)).Append(" ms\n");
        return output.ToString();
    }
}
'@
Add-Type -TypeDefinition $source -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase

$process = Get-Process -Name rekordbox -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $process) { Write-Output 'rekordbox is not running. Nothing was recorded.'; exit 1 }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)
$log = Join-Path $Out 'summary.txt'
function Note([string]$line) { Write-Output $line; [IO.File]::AppendAllText($log, "$line`n", $utf8) }

Note "rekordbox $($process.MainModule.FileVersionInfo.FileVersion), Windows $([Environment]::OSVersion.Version), culture $((Get-Culture).Name)"
$cpu = $process.TotalProcessorTime
$end = (Get-Date).AddSeconds($Seconds)
$last = @{}
$number = 0
$timed = $false
while ((Get-Date) -lt $end) {
  $process.Refresh()
  if ($process.HasExited) { Note 'rekordbox was closed.'; break }
  $index = 0
  foreach ($window in [Recorder]::Windows($process.Id)) {
    $ms = 0.0; $count = 0; $skipped = 0
    try {
      $text = [Recorder]::Dump($window, [ref]$ms, [ref]$count, [ref]$skipped)
      if (-not $timed -and $count -gt 50) { Note ([Recorder]::Timings($window)); $timed = $true }
    } catch { Note "window ${index}: $($_.Exception.Message)"; $index++; continue }
    $at = (Get-Date).ToString('HH:mm:ss.fff')
    if ($last[$index] -ne $text) {
      $last[$index] = $text
      $name = '{0:d4}-window{1}.jsonl' -f $number, $index
      [IO.File]::WriteAllText((Join-Path $Out $name), $text, $utf8)
    } else { $name = 'unchanged' }
    Note ("{0} window {1}: {2} elements, {3} rows left out, {4:n0} ms, {5}" -f $at, $index, $count, $skipped, $ms, $name)
    $index++
  }
  if ($index -eq 0) { Note 'rekordbox has no window right now.' }
  $number++
  Start-Sleep -Milliseconds 1500
}
if (-not $process.HasExited) { $process.Refresh(); Note ("rekordbox used {0:n1} s of processor time meanwhile" -f ($process.TotalProcessorTime - $cpu).TotalSeconds) }
Note 'Done.'
