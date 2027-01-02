// akouo-hands: the Mac side of hand mouse. Talks to akouo in lines of JSON.
//
// Out: {"ready":…}, {"t":…,"hands":[…]} for each camera picture, {"cursor":…,"target":…}, {"error":…}
// In:  {"camera":true,"cameraName":…}, {"snap":true}, and a Command (Output.swift) for each picture
//
// It needs the Accessibility and Camera permissions akouo already asks for. Everything it holds down
// is let go when akouo stops talking to it, and it quits when akouo does.
import AppKit

if CommandLine.arguments.contains("--self-test") { selfTest() }
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--image" { readImage(CommandLine.arguments[2]) }

let dry = ProcessInfo.processInfo.environment["AKOUO_HANDS_DRY"] != nil
let output = Output(dry: dry)
let tracker = Tracker()

func quit() -> Never {
    output.releaseAll()
    exit(0)
}

DispatchQueue.global(qos: .userInteractive).async {
    while let line = readLine() {
        guard let command = try? JSONDecoder().decode(Command.self, from: Data(line.utf8)) else {
            say(["error": "could not read: \(line.prefix(80))"])
            continue
        }
        DispatchQueue.main.async {
            output.take(command)
            if command.camera == true { tracker.start(named: command.cameraName) }
            if command.camera == false { tracker.stop(); output.releaseAll() }
        }
    }
    DispatchQueue.main.async { quit() }
}
signal(SIGTERM, SIG_IGN)
let terminated = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
terminated.setEventHandler { quit() }
terminated.resume()

say(["ready": ["accessibility": AXIsProcessTrusted()]])
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.run()
