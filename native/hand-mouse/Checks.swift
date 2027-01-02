import AppKit

/// `--image file`: prints the hands in a picture, to check the tracker without a camera.
func readImage(_ path: String) -> Never {
    guard let data = FileManager.default.contents(atPath: path), let image = NSBitmapImageRep(data: data)?.cgImage else { exit(1) }
    var buffer: CVPixelBuffer?
    CVPixelBufferCreate(nil, image.width, image.height, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &buffer)
    guard let buffer else { exit(1) }
    CVPixelBufferLockBaseAddress(buffer, [])
    CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: image.width, height: image.height, bitsPerComponent: 8,
              bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpaceCreateDeviceRGB(),
              bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)?
        .draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    CVPixelBufferUnlockBaseAddress(buffer, [])
    Tracker().report(buffer, at: 0)
    exit(0)
}

/// `--self-test`: checks the parts that need no camera or permission.
func selfTest() -> Never {
    var failed = 0
    func check(_ ok: Bool, _ what: String) {
        if !ok { failed += 1; print("FAILED: \(what)") }
    }
    let button = Target(frame: CGRect(x: 100, y: 100, width: 20, height: 20), pulls: true)
    let big = Target(frame: CGRect(x: 0, y: 0, width: 500, height: 500), pulls: true)
    let close = Target(frame: CGRect(x: 100, y: 100, width: 14, height: 14), pulls: false)
    let beside = CGPoint(x: 80, y: 110)

    var m = Magnet()
    m.found(button)
    check(m.step(cursor: beside, moving: false) == nil, "a cursor that has not moved is left alone")
    check(m.step(cursor: beside, moving: true) == nil, "nothing pulls mid-move")
    var p = beside
    for _ in 0..<240 { p = m.step(cursor: p, moving: false) ?? p }
    check(hypot(p.x - 110, p.y - 110) < 1.5, "a resting cursor slides onto the button")
    check(m.step(cursor: CGPoint(x: 125, y: 110), moving: false) == nil, "a trackpad nudge is not fought")
    check(m.clickPoint(cursor: CGPoint(x: 90, y: 110)) == CGPoint(x: 110, y: 110), "a near click lands on the button")
    check(m.clickPoint(cursor: CGPoint(x: 20, y: 110)) == nil, "a far click stays put")
    check(Magnet.pick([big, button], near: CGPoint(x: 110, y: 110)) == button, "the smallest of several wins")
    check(Magnet.pick([close], near: CGPoint(x: 95, y: 105)) == nil, "window controls never pull")

    check(Keys.parse("Control+Right")?.code == 124, "arrows")
    check(Keys.parse("Return")?.code == 36, "Return")
    check(Keys.parse("Command+Shift+C")?.flags == [.maskCommand, .maskShift], "modifiers")
    check(Keys.parse("Command+C") != nil && Keys.parse("Command+,") != nil, "typed keys")
    check(Keys.parse("Shift")?.isModifier == true, "a modifier alone")
    check(Keys.parse("Banana") == nil && Keys.parse("Banana+C") == nil, "nonsense is refused")
    print(failed == 0 ? "ok" : "\(failed) failed")
    exit(failed == 0 ? 0 : 1)
}
