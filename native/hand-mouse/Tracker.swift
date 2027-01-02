import AVFoundation
import Vision

/// Camera -> Apple Vision -> hand points, printed for akouo. Pictures are never kept or sent.
final class Tracker: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let queue = DispatchQueue(label: "camera", qos: .userInteractive)
    private let session = AVCaptureSession()
    private let request: VNDetectHumanHandPoseRequest = {
        let r = VNDetectHumanHandPoseRequest()
        r.maximumHandCount = 2
        return r
    }()
    private var device: AVCaptureDevice?

    // Best first. It steps down when tracking can't keep up, and to the last when the Mac is hot or saving power.
    private static let levels: [(height: Int32, rate: Double)] = [(1080, 60), (1080, 30), (720, 30)]
    private var slowed = 0, level = -1
    private var spent = 0.0, pictures = 0, checked = 0.0

    func start(named name: String?) {
        queue.async { [self] in
            guard !session.isRunning else { return }
            let cameras = AVCaptureDevice.DiscoverySession(
                deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera], mediaType: .video, position: .unspecified).devices
            guard let camera = cameras.first(where: { name?.hasPrefix($0.localizedName) == true }) ?? AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: camera) else { return say(["error": "no camera"]) }
            device = camera
            session.beginConfiguration()
            session.inputs.forEach(session.removeInput)
            session.outputs.forEach(session.removeOutput)
            let output = AVCaptureVideoDataOutput()
            output.alwaysDiscardsLateVideoFrames = true
            output.setSampleBufferDelegate(self, queue: queue)
            guard session.canAddInput(input), session.canAddOutput(output) else {
                session.commitConfiguration()
                return say(["error": "no camera"])
            }
            session.addInput(input)
            session.addOutput(output)
            if let c = output.connection(with: .video) {
                c.automaticallyAdjustsVideoMirroring = false
                c.isVideoMirrored = false
            }
            level = -1
            slowed = 0
            adjust()
            session.commitConfiguration()
            session.startRunning()
        }
    }

    func stop() {
        queue.async { [self] in if session.isRunning { session.stopRunning() } }
    }

    private func adjust() {
        let info = ProcessInfo.processInfo
        let strained = info.isLowPowerModeEnabled || info.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue
        let wanted = strained ? Self.levels.count - 1 : slowed
        guard wanted != level, let device else { return }
        level = wanted
        let (height, rate) = Self.levels[wanted]
        func size(_ f: AVCaptureDevice.Format) -> CMVideoDimensions { CMVideoFormatDescriptionGetDimensions(f.formatDescription) }
        func fastest(_ f: AVCaptureDevice.Format) -> Double { f.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 0 }
        // Wide pictures no taller than wanted: the best rate up to the wanted one, then the tallest.
        let usable = device.formats.filter { size($0).height <= height && size($0).width > size($0).height }
        guard let format = usable.max(by: { (min(fastest($0), rate), size($0).height) < (min(fastest($1), rate), size($1).height) }),
              let range = format.videoSupportedFrameRateRanges.max(by: { $0.maxFrameRate < $1.maxFrameRate }),
              (try? device.lockForConfiguration()) != nil else { return }
        device.activeFormat = format
        device.activeVideoMinFrameDuration = range.maxFrameRate > rate ? CMTime(value: 1, timescale: CMTimeScale(rate)) : range.minFrameDuration
        device.unlockForConfiguration()
        say(["tracking": ["height": Int(size(format).height), "rate": Int(min(range.maxFrameRate, rate))]])
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let picture = buffer.imageBuffer else { return }
        let began = now()
        report(picture, at: buffer.presentationTimeStamp.seconds * 1000)
        spent += now() - began
        pictures += 1
        guard began - checked > 3 else { return }
        if checked > 0, spent / Double(pictures) > 0.8 / Self.levels[level].rate { slowed = min(slowed + 1, Self.levels.count - 1) }
        (spent, pictures, checked) = (0, 0, began)
        adjust()
    }

    func report(_ picture: CVPixelBuffer, at t: Double) {
        try? VNImageRequestHandler(cvPixelBuffer: picture).perform([request])
        let aspect = Double(CVPixelBufferGetWidth(picture)) / Double(CVPixelBufferGetHeight(picture))
        say(["t": t, "hands": Self.hands(request.results ?? [], aspect: aspect)])
    }

    /// The order every part of akouo uses (MediaPipe's).
    private static let order: [VNHumanHandPoseObservation.JointName] = [
        .wrist, .thumbCMC, .thumbMP, .thumbIP, .thumbTip, .indexMCP, .indexPIP, .indexDIP, .indexTip,
        .middleMCP, .middlePIP, .middleDIP, .middleTip, .ringMCP, .ringPIP, .ringDIP, .ringTip,
        .littleMCP, .littlePIP, .littleDIP, .littleTip,
    ]

    static func hands(_ found: [VNHumanHandPoseObservation], aspect: Double) -> [[String: Any]] {
        var hands = found.compactMap { o -> (left: Bool, points: [[Double]])? in
            guard let p = try? o.recognizedPoints(.all) else { return nil }
            let points = order.compactMap { name -> [Double]? in
                guard let q = p[name], q.confidence > 0.05 else { return nil }
                return [(q.location.x * aspect * 1e4).rounded() / 1e4, ((1 - q.location.y) * 1e4).rounded() / 1e4, 0]
            }
            return points.count == order.count ? (o.chirality == .left, points) : nil
        }
        // Two hands are never the same one. The picture is not mirrored, so the user's left is on its right.
        if hands.count == 2, hands[0].left == hands[1].left {
            let first = hands[0].points[0][0] > hands[1].points[0][0]
            (hands[0].left, hands[1].left) = (first, !first)
        }
        return hands.map { ["side": $0.left ? "left" : "right", "points": $0.points] }
    }
}
