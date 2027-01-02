// Moves, resizes and closes the front window.
using System;
using System.Collections.Generic;
using System.Text;

class FrontWindow {
  // Never these: closing the desktop asks to shut the computer down.
  static readonly HashSet<string> Shell = new HashSet<string> { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd" };
  readonly bool dry;
  bool grabbed;
  IntPtr window;
  double x, y, w, h; // as it was when grabbed

  public FrontWindow(bool dry) { this.dry = dry; }

  /// `c` is how far to move (x, y) and grow (width, height) since the grab, in pixels. Null lets go.
  public void Drag(double[] c, double scale) {
    if (c == null || c.Length != 4) { grabbed = false; window = IntPtr.Zero; return; }
    if (!grabbed) { grabbed = true; Grab(); }
    if (!dry && window == IntPtr.Zero) return;
    // It grows from its middle, as if each hand held a side.
    double nw = Math.Max(Math.Min(w, 240 * scale), w + c[2]), nh = Math.Max(Math.Min(h, 160 * scale), h + c[3]);
    int nx = (int)Math.Round(x + w / 2 + c[0] - nw / 2), ny = (int)Math.Round(y + h / 2 + c[1] - nh / 2);
    if (dry) { Program.Did("window " + nx + " " + ny + " " + (int)nw + " " + (int)nh); return; }
    const uint NOSIZE = 1, NOZORDER = 4, NOACTIVATE = 0x10, ASYNC = 0x4000;
    bool sizable = (Native.GetWindowLong(window, -16) & 0x40000) != 0;
    bool resize = sizable && (c[2] != 0 || c[3] != 0);
    if (!resize) { nx = (int)Math.Round(x + c[0]); ny = (int)Math.Round(y + c[1]); }
    Native.SetWindowPos(window, IntPtr.Zero, nx, ny, (int)nw, (int)nh, NOZORDER | NOACTIVATE | ASYNC | (resize ? 0 : NOSIZE));
  }

  /// Asks it to close, so the app can still ask about unsaved work.
  public void Close() {
    if (dry) { Program.Did("close window"); return; }
    var front = Front();
    if (front != IntPtr.Zero) Native.PostMessage(front, 0x112, new IntPtr(0xF060), IntPtr.Zero);
  }

  void Grab() {
    if (dry) { x = y = 100; w = 800; h = 600; return; }
    window = Front();
    if (window == IntPtr.Zero) return;
    if (Native.IsZoomed(window)) Native.ShowWindow(window, 9); // a maximized window cannot move
    Native.RECT r;
    if (!Native.GetWindowRect(window, out r)) { window = IntPtr.Zero; return; }
    x = r.Left; y = r.Top; w = r.Right - r.Left; h = r.Bottom - r.Top;
  }

  static IntPtr Front() {
    var front = Native.GetForegroundWindow();
    var name = new StringBuilder(64);
    Native.GetClassName(front, name, name.Capacity);
    return Shell.Contains(name.ToString()) ? IntPtr.Zero : front;
  }
}
