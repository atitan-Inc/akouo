// Pulls a resting cursor onto the clickable thing next to it. The same rules as the Mac's Magnet.swift.
using System;
using System.Collections.Generic;

struct Spot {
  public double X, Y;
  public Spot(double x, double y) { X = x; Y = y; }
  public double To(Spot o) { return Math.Sqrt((X - o.X) * (X - o.X) + (Y - o.Y) * (Y - o.Y)); }
}

/// Something clickable on screen.
class Target {
  public double X, Y, W, H;
  /// False for things too risky to pull the cursor onto, like a window's close button.
  public bool Pulls;
  public Target(double x, double y, double w, double h, bool pulls) { X = x; Y = y; W = w; H = h; Pulls = pulls; }

  /// 0 when the point is inside.
  public double Distance(Spot p) {
    double dx = Math.Max(Math.Max(X - p.X, 0), p.X - (X + W)), dy = Math.Max(Math.Max(Y - p.Y, 0), p.Y - (Y + H));
    return Math.Sqrt(dx * dx + dy * dy);
  }

  /// Nearest comfortable spot inside: the middle of small things, just inside the edge of big ones.
  public Spot Aim(Spot p) {
    double ix = Math.Min(12, W / 2), iy = Math.Min(12, H / 2);
    return new Spot(Math.Min(Math.Max(p.X, X + ix), X + W - ix), Math.Min(Math.Max(p.Y, Y + iy), Y + H - iy));
  }
}

class Magnet {
  public const double Friction = 0.6; // speed multiplier over a target
  const double Radius = 32;
  public Target Target;
  bool armed; // one pull per stop, so it never fights the real mouse

  /// Closest wins; inside several, the smallest wins.
  public static Target Pick(IEnumerable<Target> found, Spot p) {
    Target best = null;
    foreach (var t in found) {
      double d = t.Distance(p);
      if (d > (t.Pulls ? Radius : 0)) continue;
      double b = best == null ? double.MaxValue : best.Distance(p);
      if (d < b || (d == b && t.W * t.H < best.W * best.H)) best = t;
    }
    return best;
  }

  public void Reset() { Target = null; armed = false; }

  /// Call at screen rate. Returns where the cursor should go now, if anywhere.
  public Spot? Step(Spot cursor, bool moving) {
    if (Target != null && Pick(new[] { Target }, cursor) == null) Target = null;
    if (moving) { armed = true; return null; }
    if (!armed || Target == null) return null;
    var goal = Target.Aim(cursor);
    double away = goal.To(cursor);
    if (Target.Distance(cursor) == 0 && away <= 1) { armed = false; return null; }
    return away < 2 ? goal : new Spot(cursor.X + (goal.X - cursor.X) * 0.1, cursor.Y + (goal.Y - cursor.Y) * 0.1);
  }

  /// Where a click starting now should land.
  public Spot? ClickPoint(Spot cursor) {
    if (Target == null || Target.Distance(cursor) == 0 || Pick(new[] { Target }, cursor) == null) return null;
    return Target.Aim(cursor);
  }
}
