// Moves the cursor and presses things. Everything here runs under `gate`.
//
// akouo sends a speed for each camera picture; the cursor moves at screen rate in between.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;

class Output {
  const double Silence = 0.3; // after this long without a word from akouo, let go
  const double Slop = 8;
  const double WheelForPoint = 1.2; // a notch is 120, and moves most pages about 100 points
  const int WheelStep = 40;
  static readonly Stopwatch Clock = Stopwatch.StartNew();
  static double Now { get { return Clock.Elapsed.TotalSeconds; } }

  public readonly object Gate = new object();
  readonly bool dry;
  readonly Finder finder = new Finder();
  readonly Magnet magnet = new Magnet();
  readonly FrontWindow window;
  bool snapping = true, pointing;
  Spot position, steer, looked, clicked;
  double scroll, scrollRest, scale = 1;
  double heard = Now, ticked = Now, lookedAt, reportedAt, clickedAt = double.MinValue;
  int clicks;
  string reported = "";
  readonly List<string> buttons = new List<string>(), keys = new List<string>(); // held, in order

  public Output(bool dry) {
    this.dry = dry;
    window = new FrontWindow(dry);
    position = dry ? new Spot(500, 500) : Real();
  }

  static Spot Real() {
    Native.POINT p;
    return Native.GetCursorPos(out p) ? new Spot(p.X, p.Y) : new Spot(0, 0);
  }

  static double Number(object o) { return Convert.ToDouble(o, System.Globalization.CultureInfo.InvariantCulture); }
  static double[] Numbers(object o) { var a = o as IEnumerable; return a == null || o is string ? null : a.Cast<object>().Select(Number).ToArray(); }

  /// One line from akouo.
  public void Take(Dictionary<string, object> c) {
    heard = Now;
    object v;
    if (c.TryGetValue("snap", out v) && v is bool) snapping = (bool)v;
    if (c.TryGetValue("steer", out v)) {
      var s = Numbers(v);
      if (s != null && s.Length == 2) {
        steer = new Spot(s[0], s[1]);
        object change;
        var drag = c.TryGetValue("window", out change) ? Numbers(change) : null;
        window.Drag(drag == null ? null : drag.Select(d => d * scale).ToArray(), scale);
      }
    }
    if (c.TryGetValue("scroll", out v)) scroll = Number(v);
    if (c.TryGetValue("pointing", out v) && v is bool) pointing = (bool)v;
    if (c.TryGetValue("events", out v) && v is IEnumerable)
      foreach (var e in ((IEnumerable)v).OfType<Dictionary<string, object>>()) {
        object name, d;
        bool? down = e.TryGetValue("down", out d) && d is bool ? (bool?)d : null;
        if (e.TryGetValue("button", out name)) Press(name as string, down ?? true);
        if (e.TryGetValue("keys", out name) && name is string) PressKeys((string)name, down);
        if (e.TryGetValue("close", out name) && true.Equals(name)) window.Close();
      }
    if (c.TryGetValue("camera", out v) && false.Equals(v)) ReleaseAll();
  }

  public void ReleaseAll() {
    steer = new Spot(0, 0);
    scroll = 0;
    pointing = false;
    window.Drag(null, 1);
    foreach (var b in buttons.ToArray()) Press(b, false);
    foreach (var k in keys.AsEnumerable().Reverse().ToArray()) PressKeys(k, false);
  }

  public void Tick() {
    double t = Now, dt = Math.Min(0.05, t - ticked);
    ticked = t;
    if (t - heard > Silence) ReleaseAll();
    if (!dry) {
      var real = Real();
      if (real.To(position) > 2) position = real; // the mouse moved it
      scale = Native.Scale(position.X, position.Y);
    }
    bool moving = steer.X != 0 || steer.Y != 0;
    if (moving) {
      double over = scale * dt * (magnet.Target != null && magnet.Target.Distance(position) == 0 && buttons.Count == 0 ? Magnet.Friction : 1);
      Move(new Spot(position.X + steer.X * over, position.Y + steer.Y * over));
    }
    Snap(moving, t);
    if (scroll != 0) {
      scrollRest += scroll * dt * WheelForPoint;
      int whole = (int)(scrollRest / WheelStep) * WheelStep;
      if (whole != 0) { scrollRest -= whole; Wheel(whole); }
    }
    Report(t);
  }

  void Snap(bool moving, double t) {
    if (!snapping || !pointing || buttons.Count > 0 || dry) { magnet.Reset(); return; }
    var p = magnet.Step(position, moving);
    if (p != null) Move(p.Value);
    if (position.To(looked) <= 1 && t - lookedAt <= 0.25) return;
    looked = position;
    lookedAt = t;
    finder.Look(position, found => { lock (Gate) if (pointing) magnet.Target = found; });
  }

  /// Tells akouo where to draw, at most 60 times a second and only when something changed.
  void Report(double t) {
    if (t - heard >= Silence || t - reportedAt <= 1.0 / 60) return;
    var g = magnet.Target;
    var target = g == null ? null : new[] { g.X, g.Y, g.W, g.H };
    string text = position.X + " " + position.Y + " " + (g == null ? "" : string.Join(" ", target));
    if (text == reported) return;
    reportedAt = t;
    reported = text;
    Program.Say(new Dictionary<string, object> { { "cursor", new[] { position.X, position.Y } }, { "target", target } });
  }

  void Move(Spot p) {
    position = Clamp(p);
    if (dry) { if (buttons.Count > 0) Program.Did("mouse " + (buttons.Contains("left") ? 6 : 7) + " clicks " + clicks); return; }
    // From 0 to 65535 over all screens together.
    int left = Native.GetSystemMetrics(76), top = Native.GetSystemMetrics(77), w = Native.GetSystemMetrics(78), h = Native.GetSystemMetrics(79);
    const uint MOVE = 1, VIRTUALDESK = 0x4000, ABSOLUTE = 0x8000;
    Native.Send(Native.Mouse(MOVE | VIRTUALDESK | ABSOLUTE, (int)Math.Ceiling((Math.Round(position.X) - left) * 65536 / w), (int)Math.Ceiling((Math.Round(position.Y) - top) * 65536 / h), 0));
  }

  void Press(string button, bool down) {
    bool left = button == "left";
    if ((!left && button != "right") || buttons.Contains(button) == down) return;
    if (down) {
      var p = snapping ? magnet.ClickPoint(position) : null;
      if (p != null) Move(p.Value);
      bool again = left && Now - clickedAt < (dry ? 0.5 : Native.GetDoubleClickTime() / 1000.0) && position.To(clicked) < Slop * scale;
      if (again && position.To(clicked) > 0) Move(clicked); // Windows wants both clicks in one place
      clicks = again ? clicks + 1 : 1;
      clickedAt = left ? Now : double.MinValue;
      clicked = position;
      buttons.Add(button);
    } else buttons.Remove(button);
    if (dry) Program.Did("mouse " + (left ? (down ? 1 : 2) : (down ? 3 : 4)) + " clicks " + clicks);
    else Native.Send(Native.Mouse(left ? (down ? 2u : 4u) : (down ? 8u : 16u), 0, 0, 0));
  }

  void Wheel(int amount) {
    if (dry) Program.Did("scroll " + (amount > 0 ? "up" : "down"));
    else Native.Send(Native.Mouse(0x800, 0, 0, amount));
  }

  /// `down` null presses and lets go.
  void PressKeys(string shortcut, bool? down) {
    var parsed = Keys.Parse(shortcut);
    if (parsed == null) { Program.Say(new Dictionary<string, object> { { "error", "unknown keys: " + shortcut } }); return; }
    if (down == true && keys.Contains(shortcut)) return;
    if (down == false && !keys.Contains(shortcut)) return;
    if (down != false) Key(parsed, true, shortcut);
    if (down == true) keys.Add(shortcut);
    if (down == false) keys.Remove(shortcut);
    if (down != true) Key(parsed, false, shortcut);
  }

  void Key(List<ushort> parsed, bool down, string name) {
    if (dry) { Program.Did("keys " + name + " " + (down ? "down" : "up")); return; }
    var order = down ? parsed : parsed.AsEnumerable().Reverse();
    Native.Send(order.Select(k => Native.Key(k, down)).ToArray());
  }

  /// Free to cross between screens, but never off all of them.
  Spot Clamp(Spot p) {
    var screens = System.Windows.Forms.Screen.AllScreens;
    Func<Spot, System.Windows.Forms.Screen> on = q => screens.FirstOrDefault(s => s.Bounds.Contains((int)Math.Floor(q.X), (int)Math.Floor(q.Y)));
    if (on(p) != null) return p;
    var b = (on(position) ?? screens[0]).Bounds;
    return new Spot(Math.Min(Math.Max(p.X, b.Left), b.Right - 1), Math.Min(Math.Max(p.Y, b.Top), b.Bottom - 1));
  }
}
