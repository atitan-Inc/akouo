using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

static class Checks {
  static int failed;
  static void Check(bool ok, string what) {
    if (!ok) { failed++; Console.WriteLine("FAILED: " + what); }
  }
  static int Done() {
    Console.WriteLine(failed == 0 ? "ok" : failed + " failed");
    return failed == 0 ? 0 : 1;
  }

  /// `--self-test`: the parts that touch nothing. The same checks as the Mac's.
  public static int Self() {
    var button = new Target(100, 100, 20, 20, true);
    var big = new Target(0, 0, 500, 500, true);
    var close = new Target(100, 100, 14, 14, false);
    var p = new Spot(80, 110);
    var m = new Magnet { Target = button };
    Check(m.Step(p, false) == null, "a cursor that has not moved is left alone");
    Check(m.Step(p, true) == null, "nothing pulls mid-move");
    for (int i = 0; i < 240; i++) p = m.Step(p, false) ?? p;
    Check(p.To(new Spot(110, 110)) < 1.5, "a resting cursor slides onto the button");
    Check(m.Step(new Spot(125, 110), false) == null, "a nudge of the mouse is not fought");
    var at = m.ClickPoint(new Spot(90, 110));
    Check(at != null && at.Value.To(new Spot(110, 110)) == 0, "a near click lands on the button");
    Check(m.ClickPoint(new Spot(20, 110)) == null, "a far click stays put");
    Check(Magnet.Pick(new[] { big, button }, new Spot(110, 110)) == button, "the smallest of several wins");
    Check(Magnet.Pick(new[] { close }, new Spot(95, 105)) == null, "window controls never pull");
    Check(Keys.Parse("Super+Control+Right").SequenceEqual(new ushort[] { 0x5B, 0x11, 0x27 }), "switching desktop");
    Check(Keys.Parse("Return")[0] == 0x0D && Keys.Parse("F5")[0] == 0x74 && Keys.Parse("num3")[0] == 0x63, "named keys");
    Check(Keys.Parse("Control+C") != null && Keys.Parse("Control+,") != null, "typed keys");
    Check(Keys.Parse("Banana") == null && Keys.Parse("Banana+C") == null, "nonsense is refused");
    return Done();
  }

  /// `--live-test`: really moves, clicks, types, scrolls, resizes and closes, on a window of its own.
  /// For GitHub's Windows computers: it takes over the mouse for a few seconds.
  public static int Live() {
    Form form = null;
    TextBox box = null;
    Button button = null;
    int clicked = 0, doubled = 0, wheel = 0;
    bool closed = false;
    var shown = new ManualResetEvent(false);
    var ui = new Thread(() => {
      form = new Form { Text = "akouo live test", StartPosition = FormStartPosition.Manual, Left = 150, Top = 150, Width = 500, Height = 400, TopMost = true };
      box = new TextBox { Left = 30, Top = 30, Width = 200 };
      button = new Button { Left = 30, Top = 120, Width = 90, Height = 30, Text = "Press" };
      button.Click += delegate { clicked++; };
      form.DoubleClick += delegate { doubled++; };
      form.MouseWheel += (s, e) => wheel += e.Delta;
      form.Controls.Add(box);
      form.Controls.Add(button);
      form.Shown += delegate { form.Activate(); Native.SetForegroundWindow(form.Handle); shown.Set(); };
      form.FormClosed += delegate { closed = true; };
      Application.Run(form);
    }) { IsBackground = true };
    ui.SetApartmentState(ApartmentState.STA);
    ui.Start();
    shown.WaitOne(10000);
    Thread.Sleep(500);

    var output = new Output(false);
    Program.Start(output);
    var still = new[] { 0.0, 0.0 };
    Action<Dictionary<string, object>> send = c => { lock (output.Gate) output.Take(c); };
    Func<string, object, Dictionary<string, object>> e1 = (k, v) => new Dictionary<string, object> { { k, v } };
    Action<Dictionary<string, object>[]> events = list => { send(e1("events", list)); Thread.Sleep(250); };
    Action click = () => events(new[] {
      new Dictionary<string, object> { { "button", "left" }, { "down", true } }, new Dictionary<string, object> { { "button", "left" }, { "down", false } } });
    Func<Control, int, int, Spot> spot = (c, dx, dy) => {
      var q = (System.Drawing.Point)form.Invoke((Func<System.Drawing.Point>)(() => c.PointToScreen(new System.Drawing.Point(dx, dy))));
      return new Spot(q.X, q.Y);
    };
    Action<Spot> go = s => { Cursor.Position = new System.Drawing.Point((int)s.X, (int)s.Y); Thread.Sleep(60); };

    go(new Spot(300, 300));
    for (int i = 0; i < 10; i++) { send(new Dictionary<string, object> { { "steer", new[] { 400.0, 200.0 } } }); Thread.Sleep(50); }
    send(e1("steer", still));
    Thread.Sleep(50);
    var at = Cursor.Position;
    Check(at.X > 400 && at.X < 560 && at.Y > 350 && at.Y < 430, "moves the cursor: it is at " + at);

    var found = Finder.Search(spot(button, -12, 15));
    var corner = spot(button, 0, 0);
    Check(found != null && Math.Abs(found.X - corner.X) < 3 && Math.Abs(found.W - 90) < 3, "finds a button beside the cursor");
    go(spot(button, 20, 10));
    click();
    Check(clicked == 1, "clicks: " + clicked);
    go(spot(form, 300, 250));
    click();
    Thread.Sleep(50);
    click();
    Check(doubled == 1, "double clicks: " + doubled);
    for (int i = 0; i < 6; i++) { send(new Dictionary<string, object> { { "steer", still }, { "scroll", -1000.0 } }); Thread.Sleep(50); }
    send(e1("scroll", 0.0));
    Thread.Sleep(100);
    Check(wheel < -120, "scrolls down: " + wheel);

    go(spot(box, 20, 8));
    click();
    events(new[] { e1("keys", "A"), e1("keys", "Shift+B"), e1("keys", "Home"), e1("keys", "C") });
    var text = (string)form.Invoke((Func<string>)(() => box.Text));
    Check(text == "caB", "types: " + text);

    Func<System.Drawing.Rectangle> bounds = () => (System.Drawing.Rectangle)form.Invoke((Func<System.Drawing.Rectangle>)(() => form.Bounds));
    var before = bounds();
    foreach (var c in new[] { new[] { 0.0, 0, 0, 0 }, new[] { 50.0, 20, 100, 0 } }) {
      send(new Dictionary<string, object> { { "steer", still }, { "window", c } });
      Thread.Sleep(150);
    }
    var after = bounds();
    Check(after.X == before.X && after.Y == before.Y + 20 && after.Width == before.Width + 100, "moves and resizes the window: " + before + " to " + after);
    send(e1("steer", still));
    events(new[] { e1("close", true) });
    Thread.Sleep(300);
    Check(closed, "closes the window");
    return Done();
  }
}
