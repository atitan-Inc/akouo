// Reads shortcuts written the way Electron writes them, such as Control+Shift+4.
using System.Collections.Generic;

static class Keys {
  static readonly Dictionary<string, ushort> Modifiers = new Dictionary<string, ushort> {
    { "Control", 0x11 }, { "Alt", 0x12 }, { "Shift", 0x10 }, { "Super", 0x5B }, { "Command", 0x5B }
  };
  static readonly Dictionary<string, ushort> Named = new Dictionary<string, ushort> {
    { "Return", 0x0D }, { "Space", 0x20 }, { "Tab", 0x09 }, { "Escape", 0x1B }, { "Backspace", 0x08 }, { "Delete", 0x2E },
    { "Home", 0x24 }, { "End", 0x23 }, { "PageUp", 0x21 }, { "PageDown", 0x22 },
    { "Left", 0x25 }, { "Up", 0x26 }, { "Right", 0x27 }, { "Down", 0x28 },
    { "nummult", 0x6A }, { "numadd", 0x6B }, { "numsub", 0x6D }, { "numdec", 0x6E }, { "numdiv", 0x6F }
  };

  static Keys() {
    for (int i = 1; i <= 24; i++) Named["F" + i] = (ushort)(0x6F + i);
    for (int i = 0; i <= 9; i++) Named["num" + i] = (ushort)(0x60 + i);
  }

  /// The keys to press, in order, or null if it makes no sense.
  public static List<ushort> Parse(string shortcut) {
    var parts = shortcut.Split('+');
    var keys = new List<ushort>();
    for (int i = 0; i < parts.Length; i++) {
      ushort key;
      if (Modifiers.TryGetValue(parts[i], out key)) keys.Add(key);
      else if (i < parts.Length - 1) return null;
      else if (Named.TryGetValue(parts[i], out key)) keys.Add(key);
      else if (parts[i].Length == 1) {
        // The key that types this on the keyboard layout in use: C is not in the same place on all of them.
        var layout = Native.GetKeyboardLayout(Native.GetWindowThreadProcessId(Native.GetForegroundWindow(), System.IntPtr.Zero));
        short typed = Native.VkKeyScanEx(char.ToLowerInvariant(parts[i][0]), layout);
        if (typed == -1) return null;
        keys.Add((ushort)(typed & 0xFF));
      } else return null;
    }
    return keys;
  }
}
