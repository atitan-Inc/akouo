// Finds clickable things near a point through UI Automation, on a thread of its own.
using System;
using System.Collections.Generic;
using System.Threading;
using System.Windows.Automation;

class Finder {
  static readonly HashSet<ControlType> Clickable = new HashSet<ControlType> {
    ControlType.Button, ControlType.SplitButton, ControlType.Hyperlink, ControlType.CheckBox, ControlType.RadioButton,
    ControlType.ComboBox, ControlType.MenuItem, ControlType.TabItem, ControlType.Edit
  };
  static readonly HashSet<string> WindowControls = new HashSet<string> { "Close", "Minimize", "Maximize", "Restore", "Minimize-Restore", "Maximize-Restore" };
  int busy;

  /// Skips the request if the last one is still running: some apps are slow to answer.
  public void Look(Spot p, Action<Target> done) {
    if (Interlocked.Exchange(ref busy, 1) == 1) return;
    ThreadPool.QueueUserWorkItem(delegate {
      Target found = null;
      try { found = Search(p); } catch (Exception) { }
      busy = 0;
      done(found);
    });
  }

  public static Target Search(Spot p) {
    var here = At(p);
    if (here != null) return here;
    var around = new List<Target>();
    foreach (double r in new[] { 14.0, 30.0 })
      for (int i = 0; i < 8; i++) {
        var t = At(new Spot(p.X + r * Math.Cos(i * Math.PI / 4), p.Y + r * Math.Sin(i * Math.PI / 4)));
        if (t != null) around.Add(t);
      }
    return Magnet.Pick(around, p);
  }

  /// The thing under the point, or the nearest clickable parent (a link's text sits inside the link).
  static Target At(Spot p) {
    try {
      var e = AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y));
      for (int i = 0; i < 4 && e != null; i++) {
        var info = e.Current;
        var parent = TreeWalker.ControlViewWalker.GetParent(e);
        var r = info.BoundingRectangle;
        if (Clickable.Contains(info.ControlType) && !r.IsEmpty && r.Width > 3 && r.Height > 3) {
          bool control = WindowControls.Contains(info.AutomationId) || (parent != null && parent.Current.ControlType == ControlType.TitleBar);
          return new Target(r.X, r.Y, r.Width, r.Height, !control);
        }
        e = parent;
      }
    } catch (Exception) { } // it closed, or its app did not answer
    return null;
  }
}
