import AppKit
import ApplicationServices

/// Moves, resizes and closes the front window through the Accessibility API, off the main thread.
final class FrontWindow {
    private static let smallest = CGSize(width: 240, height: 160)
    private let queue = DispatchQueue(label: "windows", qos: .userInteractive)
    private let dry: Bool
    private var held: (window: AXUIElement?, frame: CGRect)?  // as it was when grabbed; `queue` only
    private let lock = NSLock()
    private var next: [Double]?  // only the newest matters, since apps can be slow to answer
    private var grabbed = false

    init(dry: Bool) { self.dry = dry }

    /// `change` is how far to move (x, y) and grow (width, height) since the grab. Nil lets go.
    func drag(_ change: [Double]?) {
        guard let change, change.count == 4 else {
            if grabbed { grabbed = false; set(nil); queue.async { self.held = nil } }
            return
        }
        if !grabbed {
            grabbed = true
            let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier
            queue.async { self.held = self.grab(pid) }
        }
        set(change)
        queue.async { self.apply() }
    }

    /// Presses its close button, so the app can still ask about unsaved work.
    func close() {
        if dry { return say(["did": "close window"]) }
        let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier
        queue.async {
            guard let window = self.front(pid), let b = self.read(window, "AXCloseButton"), CFGetTypeID(b) == AXUIElementGetTypeID() else { return }
            AXUIElementPerformAction(b as! AXUIElement, "AXPress" as CFString)
        }
    }

    private func set(_ change: [Double]?) {
        lock.lock()
        next = change
        lock.unlock()
    }

    private func apply() {
        lock.lock()
        let change = next
        next = nil
        lock.unlock()
        guard let c = change, let (window, from) = held else { return }
        let to = Self.moved(from, by: c)
        guard let window else { return say(["did": "window \(Int(to.minX)) \(Int(to.minY)) \(Int(to.width)) \(Int(to.height))"]) }
        var origin = to.origin, size = to.size
        if let p = AXValueCreate(.cgPoint, &origin) { AXUIElementSetAttributeValue(window, "AXPosition" as CFString, p) }
        if c[2] != 0 || c[3] != 0, let s = AXValueCreate(.cgSize, &size) { AXUIElementSetAttributeValue(window, "AXSize" as CFString, s) }
    }

    /// It grows from its middle, as if each hand held a side.
    static func moved(_ r: CGRect, by c: [Double]) -> CGRect {
        let w = max(min(r.width, smallest.width), r.width + c[2]), h = max(min(r.height, smallest.height), r.height + c[3])
        return CGRect(x: r.midX + c[0] - w / 2, y: r.midY + c[1] - h / 2, width: w, height: h)
    }

    private func grab(_ pid: pid_t?) -> (AXUIElement?, CGRect)? {
        if dry { return (nil, CGRect(x: 100, y: 100, width: 800, height: 600)) }
        guard let window = front(pid) else { return nil }
        var at = CGPoint.zero, size = CGSize.zero
        guard (read(window, "AXFullScreen") as? Bool) != true,
              let p = read(window, "AXPosition"), AXValueGetValue(p as! AXValue, .cgPoint, &at),
              let s = read(window, "AXSize"), AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
        return (window, CGRect(origin: at, size: size))
    }

    private func front(_ pid: pid_t?) -> AXUIElement? {
        guard let pid else { return nil }
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.25)
        guard let w = read(app, "AXFocusedWindow") ?? read(app, "AXMainWindow"), CFGetTypeID(w) == AXUIElementGetTypeID() else { return nil }
        let window = w as! AXUIElement
        AXUIElementSetMessagingTimeout(window, 0.25)
        return window
    }

    private func read(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
        var v: CFTypeRef?
        return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
    }
}
