import AppKit
import ApplicationServices

/// Finds clickable things near a point through the Accessibility API, off the main thread.
final class TargetFinder {
    private let queue = DispatchQueue(label: "targets", qos: .userInteractive)
    private let system = AXUIElementCreateSystemWide()
    private var busy = false
    private var preparedPID: pid_t = 0

    private static let clickable: Set<String> = [
        "AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXMenuItem",
        "AXMenuBarItem", "AXTextField", "AXComboBox", "AXDisclosureTriangle", "AXDockItem",
    ]
    private static let windowControls: Set<String> = [
        "AXCloseButton", "AXMinimizeButton", "AXZoomButton", "AXFullScreenButton",
    ]
    private static let probes: [CGVector] = [14.0, 30.0].flatMap { (r: Double) -> [CGVector] in
        (0..<8).map { (i: Int) -> CGVector in
            let angle = Double(i) * Double.pi / 4
            return CGVector(dx: r * cos(angle), dy: r * sin(angle))
        }
    }

    init() { AXUIElementSetMessagingTimeout(system, 0.1) }  // a hung app must not stall us

    /// Skips the request if the last one is still running.
    func look(near p: CGPoint, done: @escaping (Target?) -> Void) {
        guard !busy else { return }
        busy = true
        let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
        queue.async {
            self.prepare(pid)
            let t = self.search(near: p)
            DispatchQueue.main.async { self.busy = false; done(t) }
        }
    }

    /// Electron apps hide their contents until asked.
    private func prepare(_ pid: pid_t) {
        guard pid != 0, pid != preparedPID else { return }
        preparedPID = pid
        AXUIElementSetAttributeValue(AXUIElementCreateApplication(pid), "AXManualAccessibility" as CFString, kCFBooleanTrue)
    }

    func search(near p: CGPoint) -> Target? {
        if let t = target(at: p) { return t }
        return Magnet.pick(Self.probes.compactMap { target(at: CGPoint(x: p.x + $0.dx, y: p.y + $0.dy)) }, near: p)
    }

    /// The thing under the point, or the nearest clickable parent (a link's text sits inside the link).
    private func target(at p: CGPoint) -> Target? {
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(system, Float(p.x), Float(p.y), &hit) == .success else { return nil }
        var element = hit
        for _ in 0..<4 {
            guard let e = element else { return nil }
            if let role = read(e, "AXRole") as? String, Self.clickable.contains(role), let f = frame(e), f.width > 3, f.height > 3 {
                let control = (read(e, "AXSubrole") as? String).map(Self.windowControls.contains) ?? false
                return Target(frame: f, pulls: !control)
            }
            guard let parent = read(e, "AXParent"), CFGetTypeID(parent) == AXUIElementGetTypeID() else { return nil }
            element = (parent as! AXUIElement)
        }
        return nil
    }

    private func read(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
        var v: CFTypeRef?
        return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
    }

    private func frame(_ e: AXUIElement) -> CGRect? {
        guard let v = read(e, "AXFrame"), CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
        var r = CGRect.zero
        return AXValueGetValue(v as! AXValue, .cgRect, &r) ? r : nil
    }
}
