// akouo-hands.exe: the Windows side of hand mouse. Talks to akouo in lines of JSON, like the Mac's
// (native/hand-mouse/main.swift), but akouo finds the hands itself and this only acts.
//
// Out: {"ready":…}, {"cursor":…,"target":…}, {"error":…}
// In:  {"camera":false}, {"snap":true}, and a command (Output.cs) for each picture
//
// Everything it holds down is let go when akouo stops talking to it, and it quits when akouo does.
// Windows does not let it control apps that run as administrator.
// Written for the C# 5 compiler that is part of Windows, so building it needs nothing installed.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class Program {
  static readonly Stream Out = Console.OpenStandardOutput();

  /// Writes one line of JSON for akouo.
  public static void Say(Dictionary<string, object> line) {
    var bytes = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(line) + "\n");
    lock (Out) {
      try { Out.Write(bytes, 0, bytes.Length); Out.Flush(); } catch (IOException) { } // akouo is gone; reading ends too
    }
  }
  public static void Did(string what) { Say(new Dictionary<string, object> { { "did", what } }); }

  static int Main(string[] args) {
    Native.UseRealPixels();
    Native.timeBeginPeriod(1);
    if (Array.IndexOf(args, "--self-test") >= 0) return Checks.Self();
    if (Array.IndexOf(args, "--live-test") >= 0) return Checks.Live();

    var output = new Output(Environment.GetEnvironmentVariable("AKOUO_HANDS_DRY") != null);
    Start(output);
    Say(new Dictionary<string, object> { { "ready", new Dictionary<string, object> { { "accessibility", true } } } });
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    var json = new JavaScriptSerializer();
    for (string line; (line = input.ReadLine()) != null;) {
      try {
        var command = json.Deserialize<Dictionary<string, object>>(line);
        if (command != null) lock (output.Gate) output.Take(command);
      } catch (Exception) {
        Say(new Dictionary<string, object> { { "error", "could not read: " + line.Substring(0, Math.Min(80, line.Length)) } });
      }
    }
    lock (output.Gate) {
      output.ReleaseAll();
      Environment.Exit(0);
    }
    return 0;
  }

  public static void Start(Output output) {
    new Thread(() => {
      while (true) {
        lock (output.Gate) output.Tick();
        Thread.Sleep(8);
      }
    }) { IsBackground = true, Priority = ThreadPriority.AboveNormal }.Start();
  }
}
