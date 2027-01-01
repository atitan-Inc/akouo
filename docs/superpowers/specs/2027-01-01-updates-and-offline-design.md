# Automatic updates, and working offline

Two independent pieces of work for the same release. The owner approved the updates design as
written here and asked for the offline behaviour in the same message.

## Automatic updates

### Why
akouo has no way to update itself. Every improvement needs people to visit the website and install
again, so most never get it.

### Behaviour
- The official app checks GitHub Releases for a newer version at launch (after a short delay) and
  every six hours. The request carries nothing about the person.
- A newer version downloads in the background and installs the next time akouo quits. akouo never
  restarts by itself and never interrupts a recording.
- When an update is ready: a notice in the app ("Update ready: restart to finish") with a Restart
  button and a "What's new" link to the release page, and the same item in the tray menu. Restart is
  refused while a dictation is recording or being processed.
- Settings, in the existing About or General area: "Update automatically" (on by default), "Check
  now", the current version, and the state of the last check in plain words.
- With "Update automatically" off, akouo still checks when "Check now" is pressed, and downloads only
  when the person asks.
- Mac builds that are not signed with a Developer ID cannot install updates. They only say that a
  new version is available and open the download page. The build records whether it was signed.
- Copies built from source (not the official build) never check.
- A failed check or download is quiet: it is logged and retried at the next interval. "Check now"
  shows the reason in plain words.

### Build and release
- Uses the standard Electron updater library (`electron-updater`), reading the public GitHub
  repository's releases. This is the one new runtime dependency.
- A tagged release also publishes what the updater reads: `latest-mac.yml`, a Mac `.zip` (and its
  blockmap) beside the disk image, `latest.yml` and the Windows installer's blockmap. The existing
  installer names and the website's download links do not change.
- The updater only accepts an update signed like the running app (the library's own check on Mac and,
  when Windows signing exists, on Windows).
- Nothing is published from a build that is not a version tag.

### Approaches considered
1. GitHub Releases with the standard updater (chosen): nothing new to run or secure.
2. Update files on akouo's own site: a server to run for no gain.
3. Notify only, on every platform: safe, but most people still would not update.

### Not in this work
Windows code signing; update channels (beta); rollback; updating the current 0.2.3, which has no updater.

### Cannot be proven here
A real update installing over a real older version. That needs two real releases; the first release
after this one is the test.

## Working offline

### Why
With a cloud service chosen, a dictation made without internet gets only the basic cleanup, even
when the person has a capable model on their computer.

### Behaviour
- akouo is "offline" for a dictation when the system reports no network, or when a cloud attempt
  fails because the service could not be reached (not when the service answers with an error).
- Cleanup, whether Auto is on or off: when offline, akouo uses the best model on the computer for
  the language, chosen by the same ranked lists Auto uses ("only my computer" rules: Apple
  Intelligence, or a model installed in Ollama or LM Studio on this computer). If none is available,
  the basic cleanup is used, as today.
- As a last resort offline, when the ranked list names nothing on the computer, any model there is
  used (the chosen local model, then Apple Intelligence, then the first installed one, never one that
  runs remotely), and only with none is the basic cleanup used.
- When a cloud attempt fails because the service could not be reached, the fallback attempt is the
  on-computer pick, ahead of any other cloud service.
- Still at most two AI attempts per dictation.
- The History note says what happened in plain words, for example "You were offline, so Qwen on this
  computer cleaned this up."
- Online behaviour is unchanged.
- Speech-to-text: when a cloud speech service is chosen and akouo is offline, and the built-in
  engine and a downloaded speech model are on the computer, akouo transcribes on the computer and
  says so in the note. Otherwise the existing error is shown.
- Silent dictation needs an online model; offline it says so plainly.
- The Auto panel and Settings gain one line saying what happens offline.

### What would make this a failure
- Any new path that sends text off the computer.
- Slower dictation when online (no network probe before the first attempt; use the system's own
  online state, which is instant).
