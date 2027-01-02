import AppKit
import Carbon.HIToolbox

/// One line from akouo.
struct Command: Decodable {
    struct Event: Decodable { var button: String?; var keys: String?; var down: Bool?; var close: Bool? }
    var steer: [Double]?
    var scroll: Double?
    var pointing: Bool?
    var window: [Double]?  // move x, y and grow width, height since both hands took hold; missing when they let go
    var events: [Event]?
    var camera: Bool?
    var cameraName: String?
    var snap: Bool?
}

private let printing = NSLock()
/// Writes one line of JSON for akouo.
func say(_ line: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: line) else { return }
    printing.lock()
    defer { printing.unlock() }
    FileHandle.standardOutput.write(data + [10])
}

/// Moves the cursor and presses things. Main thread only.
///
/// akouo sends a speed for each camera picture; the cursor moves at screen rate in between.
final class Output {
    private static let silence = 0.3  // after this long without a word from akouo, let go
    private static let doubleClick = (time: 0.5, slop: 8.0)

    private let dry: Bool
    private let finder = TargetFinder()
    private let window: FrontWindow
    private var magnet = Magnet()
    private var snapping = true
    private var position: CGPoint
    private var steer = CGVector.zero, scroll = 0.0, pointing = false
    private var scrollRest = 0.0
    private var buttons: Set<String> = []
    private var keys: [String] = []  // held, in order
    private var clicks = (count: 0, at: -Double.infinity, point: CGPoint.zero)
    /// macOS only brings a clicked window forward if the click has a number of its own, as a real mouse's do.
    private var number = Int64.random(in: 1_000...30_000)
    private var heard = now(), ticked = now()
    private var looked = (point: CGPoint.zero, at: 0.0)
    private var reported = (at: 0.0, text: "")
    private var timer: Timer?

    init(dry: Bool) {
        self.dry = dry
        window = FrontWindow(dry: dry)
        position = dry ? CGPoint(x: 500, y: 500) : CGEvent(source: nil)?.location ?? .zero
        let t = Timer(timeInterval: 1 / 120, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    func take(_ c: Command) {
        heard = now()
        if let snap = c.snap { snapping = snap }
        if let s = c.steer, s.count == 2 {
            steer = CGVector(dx: s[0], dy: s[1])
            window.drag(c.window)
        }
        if let s = c.scroll { scroll = s }
        if let p = c.pointing { pointing = p }
        for e in c.events ?? [] {
            if let b = e.button { press(button: b, down: e.down ?? true) }
            if let k = e.keys { press(keys: k, down: e.down) }
            if e.close == true { window.close() }
        }
    }

    func releaseAll() {
        steer = .zero
        scroll = 0
        pointing = false
        window.drag(nil)
        for b in buttons { press(button: b, down: false) }
        for k in keys.reversed() { press(keys: k, down: false) }
    }

    private func tick() {
        let t = now(), dt = min(0.05, t - ticked)
        ticked = t
        if t - heard > Self.silence { releaseAll() }
        if !dry, let real = CGEvent(source: nil)?.location, hypot(real.x - position.x, real.y - position.y) > 2 {
            position = real  // the trackpad moved it
        }
        let moving = steer != .zero
        if moving {
            let over = magnet.target?.distance(to: position) == 0 && buttons.isEmpty ? Magnet.friction : 1
            move(to: CGPoint(x: position.x + steer.dx * dt * over, y: position.y + steer.dy * dt * over))
        }
        snap(moving: moving, at: t)
        if scroll != 0 {
            scrollRest += scroll * dt
            let whole = scrollRest.rounded(.towardZero)
            if whole != 0 { scrollRest -= whole; wheel(Int32(whole)) }
        }
        report(at: t)
    }

    private func snap(moving: Bool, at t: Double) {
        guard snapping, pointing, buttons.isEmpty, !dry else { return magnet.reset() }
        if let p = magnet.step(cursor: position, moving: moving) { move(to: p) }
        guard hypot(position.x - looked.point.x, position.y - looked.point.y) > 1 || t - looked.at > 0.25 else { return }
        looked = (position, t)
        finder.look(near: position) { [weak self] found in
            guard let self, self.pointing else { return }
            self.magnet.found(found)
        }
    }

    /// Tells akouo where to draw, at most 60 times a second and only when something changed.
    private func report(at t: Double) {
        guard t - heard < Self.silence, t - reported.at > 1 / 60 else { return }
        let target = magnet.target.map { [$0.frame.minX, $0.frame.minY, $0.frame.width, $0.frame.height].map { Double($0) } }
        let text = "\(position)\(target ?? [])"
        guard text != reported.text else { return }
        reported = (t, text)
        say(["cursor": [Double(position.x), Double(position.y)], "target": target.map { $0 as Any } ?? NSNull()])
    }

    // MARK: Doing it

    private func move(to p: CGPoint) {
        position = clamp(p)
        if buttons.contains("left") { mouse(.leftMouseDragged, .left) }
        else if buttons.contains("right") { mouse(.rightMouseDragged, .right) }
        else { mouse(.mouseMoved, .left) }
    }

    private func press(button: String, down: Bool) {
        guard button == "left" || button == "right", buttons.contains(button) != down else { return }
        let left = button == "left"
        if down {
            if snapping, let p = magnet.clickPoint(cursor: position) { move(to: p) }
            let again = now() - clicks.at < Self.doubleClick.time
                && hypot(position.x - clicks.point.x, position.y - clicks.point.y) < Self.doubleClick.slop
            clicks = (left && again ? clicks.count + 1 : 1, left ? now() : -.infinity, position)
            number += 1
            buttons.insert(button)
        }
        mouse(left ? (down ? .leftMouseDown : .leftMouseUp) : (down ? .rightMouseDown : .rightMouseUp), left ? .left : .right)
        if !down { buttons.remove(button) }
    }

    private func mouse(_ type: CGEventType, _ button: CGMouseButton) {
        if dry { return type == .mouseMoved ? () : say(["did": "mouse \(type.rawValue) clicks \(clicks.count)"]) }
        let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: position, mouseButton: button)
        if type != .mouseMoved {
            e?.setIntegerValueField(.mouseEventClickState, value: Int64(clicks.count))
            e?.setIntegerValueField(.mouseEventNumber, value: number)
        }
        e?.flags = Keys.flags(held: keys)
        e?.post(tap: .cghidEventTap)
    }

    private func wheel(_ amount: Int32) {
        if dry { return say(["did": "scroll \(amount > 0 ? "up" : "down")"]) }
        let e = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: amount, wheel2: 0, wheel3: 0)
        e?.post(tap: .cghidEventTap)
    }

    /// `down` nil presses and lets go.
    private func press(keys shortcut: String, down: Bool?) {
        guard let parsed = Keys.parse(shortcut) else { return say(["error": "unknown keys: \(shortcut)"]) }
        if down == true, keys.contains(shortcut) { return }
        if down == false, !keys.contains(shortcut) { return }
        if down != false { key(parsed, true, shortcut) }
        if down == true { keys.append(shortcut) }
        if down == false { keys.removeAll { $0 == shortcut } }
        if down != true { key(parsed, false, shortcut) }
    }

    private func key(_ k: Keys.Parsed, _ down: Bool, _ name: String) {
        if dry { return say(["did": "keys \(name) \(down ? "down" : "up")"]) }
        let e = CGEvent(keyboardEventSource: nil, virtualKey: k.code, keyDown: down)
        // A modifier on its own is up once let go; a key inside a shortcut still has its modifiers.
        e?.flags = Keys.flags(held: keys).union(k.isModifier && !down ? [] : k.flags)
        e?.post(tap: .cghidEventTap)
    }

    /// Free to cross between screens, but never off all of them.
    private func clamp(_ p: CGPoint) -> CGPoint {
        var ids = [CGDirectDisplayID](repeating: 0, count: 16), n: UInt32 = 0
        CGGetActiveDisplayList(16, &ids, &n)
        let screens = ids.prefix(Int(n)).map(CGDisplayBounds)
        if screens.contains(where: { $0.contains(p) }) { return p }
        guard let s = screens.first(where: { $0.contains(position) }) ?? screens.first else { return p }
        return CGPoint(x: min(max(p.x, s.minX), s.maxX - 1), y: min(max(p.y, s.minY), s.maxY - 1))
    }
}

func now() -> Double { ProcessInfo.processInfo.systemUptime }

/// Reads shortcuts written the way Electron writes them, such as Command+Shift+4.
enum Keys {
    struct Parsed { var code: CGKeyCode; var flags: CGEventFlags; var isModifier: Bool }

    private static let modifiers: [String: (Int, CGEventFlags)] = [
        "Command": (kVK_Command, .maskCommand), "Control": (kVK_Control, .maskControl),
        "Alt": (kVK_Option, .maskAlternate), "Shift": (kVK_Shift, .maskShift),
    ]
    private static let arrows: Set<Int> = [kVK_LeftArrow, kVK_RightArrow, kVK_UpArrow, kVK_DownArrow]
    private static let named: [String: Int] = [
        "Return": kVK_Return, "Space": kVK_Space, "Tab": kVK_Tab, "Escape": kVK_Escape, "Backspace": kVK_Delete,
        "Delete": kVK_ForwardDelete, "Home": kVK_Home, "End": kVK_End, "PageUp": kVK_PageUp, "PageDown": kVK_PageDown,
        "Left": kVK_LeftArrow, "Right": kVK_RightArrow, "Up": kVK_UpArrow, "Down": kVK_DownArrow,
        "F1": kVK_F1, "F2": kVK_F2, "F3": kVK_F3, "F4": kVK_F4, "F5": kVK_F5, "F6": kVK_F6, "F7": kVK_F7,
        "F8": kVK_F8, "F9": kVK_F9, "F10": kVK_F10, "F11": kVK_F11, "F12": kVK_F12, "F13": kVK_F13, "F14": kVK_F14,
        "F15": kVK_F15, "F16": kVK_F16, "F17": kVK_F17, "F18": kVK_F18, "F19": kVK_F19, "F20": kVK_F20,
        "num0": kVK_ANSI_Keypad0, "num1": kVK_ANSI_Keypad1, "num2": kVK_ANSI_Keypad2, "num3": kVK_ANSI_Keypad3,
        "num4": kVK_ANSI_Keypad4, "num5": kVK_ANSI_Keypad5, "num6": kVK_ANSI_Keypad6, "num7": kVK_ANSI_Keypad7,
        "num8": kVK_ANSI_Keypad8, "num9": kVK_ANSI_Keypad9, "numadd": kVK_ANSI_KeypadPlus, "numsub": kVK_ANSI_KeypadMinus,
        "nummult": kVK_ANSI_KeypadMultiply, "numdiv": kVK_ANSI_KeypadDivide, "numdec": kVK_ANSI_KeypadDecimal,
    ]

    static func parse(_ shortcut: String) -> Parsed? {
        var parts = shortcut.components(separatedBy: "+")
        let last = parts.removeLast()
        var flags: CGEventFlags = []
        for p in parts {
            guard let m = modifiers[p] else { return nil }
            flags.insert(m.1)
        }
        if let m = modifiers[last] { return Parsed(code: CGKeyCode(m.0), flags: flags.union(m.1), isModifier: true) }
        guard let code = named[last] ?? typed(last.lowercased()) else { return nil }
        // macOS marks arrow keys this way, and its own shortcuts look for it.
        if arrows.contains(code) { flags.formUnion([.maskSecondaryFn, .maskNumericPad]) }
        return Parsed(code: CGKeyCode(code), flags: flags, isModifier: false)
    }

    static func flags(held: [String]) -> CGEventFlags {
        held.compactMap(parse).reduce(into: []) { $0.formUnion($1.flags) }
    }

    /// The key that types a character on the keyboard layout in use: C is not in the same place on all of them.
    private static func typed(_ character: String) -> Int? {
        guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
              let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
        let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
        return data.withUnsafeBytes { bytes in
            let layout = bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress!
            return (0..<128).first { code in
                var dead: UInt32 = 0, length = 0, chars = [UniChar](repeating: 0, count: 4)
                let ok = UCKeyTranslate(layout, UInt16(code), UInt16(kUCKeyActionDown), 0, UInt32(LMGetKbdType()),
                                        OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &length, &chars)
                return ok == noErr && length > 0 && String(utf16CodeUnits: chars, count: length) == character
            }
        }
    }
}
