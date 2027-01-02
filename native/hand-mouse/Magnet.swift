import CoreGraphics

/// Something clickable on screen. Coordinates have the origin at the top left.
struct Target: Equatable {
    var frame: CGRect
    /// False for things too risky to pull the cursor onto, like a window's close button.
    var pulls: Bool
    init(frame: CGRect, pulls: Bool) { self.frame = frame; self.pulls = pulls }

    /// 0 when the point is inside.
    func distance(to p: CGPoint) -> Double {
        hypot(max(frame.minX - p.x, 0, p.x - frame.maxX), max(frame.minY - p.y, 0, p.y - frame.maxY))
    }

    /// Nearest comfortable spot inside: the middle of small things, just inside the edge of big ones.
    func aim(from p: CGPoint) -> CGPoint {
        let r = frame.insetBy(dx: min(12, frame.width / 2), dy: min(12, frame.height / 2))
        return CGPoint(x: min(max(p.x, r.minX), r.maxX), y: min(max(p.y, r.minY), r.maxY))
    }
}

/// Pulls a resting cursor onto the clickable thing next to it.
struct Magnet {
    static let radius = 32.0
    static let friction = 0.6  // speed multiplier over a target
    var target: Target?
    private var armed = false  // one pull per stop, so it never fights the trackpad

    init() {}

    /// Closest wins; inside several, the smallest wins.
    static func pick(_ found: [Target], near p: CGPoint) -> Target? {
        found.filter { $0.distance(to: p) <= ($0.pulls ? radius : 0) }.min {
            let a = $0.distance(to: p), b = $1.distance(to: p)
            return a == b ? $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height : a < b
        }
    }

    mutating func found(_ t: Target?) { target = t }
    mutating func reset() { target = nil; armed = false }

    /// Call at screen rate. Returns where the cursor should go now, if anywhere.
    mutating func step(cursor: CGPoint, moving: Bool) -> CGPoint? {
        if let t = target, Self.pick([t], near: cursor) == nil { target = nil }
        if moving { armed = true; return nil }
        guard armed, let t = target else { return nil }
        let goal = t.aim(from: cursor)
        let dx = goal.x - cursor.x, dy = goal.y - cursor.y
        guard t.distance(to: cursor) > 0 || hypot(dx, dy) > 1 else { armed = false; return nil }
        return hypot(dx, dy) < 2 ? goal : CGPoint(x: cursor.x + dx * 0.1, y: cursor.y + dy * 0.1)
    }

    /// Where a click starting now should land.
    func clickPoint(cursor: CGPoint) -> CGPoint? {
        guard let t = target, t.distance(to: cursor) > 0, Self.pick([t], near: cursor) != nil else { return nil }
        return t.aim(from: cursor)
    }
}
