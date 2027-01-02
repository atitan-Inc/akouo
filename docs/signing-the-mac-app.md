# Signing the Mac app

**Signing** puts aTitan's name on the app, so a Mac knows who made it. **Notarizing** means Apple
has scanned it. With both, people can open akouo without a warning, and their Mac stops asking for
the keychain password again and again.

You do this once. You need a Mac, your Apple Developer membership and access to the akouo repository
on GitHub. Apple and GitHub rename their screens from time to time; if yours looks different, look
for the closest name.

**Keep these private.** The files and passwords below let someone publish apps as aTitan. Never paste
them into a chat, an email or a document. They go only into GitHub's secrets boxes.

## The short way

On a Mac with this repository and the [GitHub command line](https://cli.github.com) signed in:

1. Run `scripts/setup-signing.sh request`. It saves a certificate request in Downloads.
2. The **Account Holder** opens [Certificates → +](https://developer.apple.com/account/resources/certificates/add),
   chooses **Developer ID Application** (and **G2 Sub-CA** if asked), uploads that file, and downloads
   the certificate.
3. Create the notarizing key as in step 3 below, and note the **Issuer ID**.
4. Run `scripts/setup-signing.sh finish <certificate.cer> <AuthKey_XXXX.p8> <Issuer ID>`. It checks
   both with Apple and sets the five GitHub secrets.

Then go on from step 6. Steps 1 to 5 below are the same thing by hand.

## 1. Create the certificate

A **certificate** is the file that proves the app comes from you. Only the **Account Holder** of the
Apple Developer account can create this kind.

1. Open **Keychain Access** (press ⌘ Space and type its name). If your Mac offers to open
   "Passwords" instead, choose Keychain Access.
2. In the menu bar: **Keychain Access → Certificate Assistant → Request a Certificate From a
   Certificate Authority…**
3. Type your email address and name, leave "CA Email Address" empty, choose **Saved to disk**, and
   click **Continue**. Save the file. This is your "certificate request".
4. Go to [developer.apple.com/account](https://developer.apple.com/account) and sign in. Open
   **Certificates, IDs & Profiles**, then **Certificates**, then click **+**.
5. Choose **Developer ID Application** and click **Continue**. (Not "Developer ID Installer" or
   "Apple Distribution".)
6. If asked about a profile type, choose **G2 Sub-CA**. Upload the file from step 3, click
   **Continue**, then **Download**.
7. Double-click the downloaded file. It is added to Keychain Access.

## 2. Export it as a `.p12` file

A `.p12` file is the certificate and its private key together, locked with a password. Do this on
the same Mac you used in step 1.

1. In Keychain Access, choose the **login** keychain and the **My Certificates** tab.
2. Find **Developer ID Application: …**. It should have a small arrow with a key under it. If there
   is no key, you are on a different Mac from step 1.
3. Right-click it and choose **Export…**. Pick the format **Personal Information Exchange (.p12)**,
   name it `akouo-signing`, and save it to **Downloads**.
4. Make up a strong password when asked, and save it in your password manager. You need it in step 5.
   (Your Mac may then ask for your own login password. That is normal.)

## 3. Create the key for notarizing

This **API key** lets the build send the app to Apple to be checked.

1. Go to [appstoreconnect.apple.com](https://appstoreconnect.apple.com) and sign in.
2. Open **Users and Access**, then the **Integrations** tab, then **App Store Connect API**, then
   **Team Keys**. (It must be a team key, not an individual one.) If you see **Request Access**, the
   Account Holder clicks it first.
3. Click **+** (or **Generate API Key**). Name it `akouo notarizing` and choose the access
   **Developer**.
4. Click **Download** next to the new key. You get a file ending in `.p8`. **Apple lets you download
   it only once**, so keep it somewhere safe.
5. Note two things from the same page: the **Key ID** (in the key's row) and the **Issuer ID** (above
   the list).

## 4. Turn the two files into text

GitHub's secrets boxes take text, not files. **base64** is a way of writing a file as text.

Open **Terminal** (⌘ Space, type Terminal). Paste this and press Return:

```
base64 -i ~/Downloads/akouo-signing.p12 | pbcopy
```

Nothing appears to happen. The text is now copied, ready to paste in step 5. Do that one before you
run the second command, which replaces what is copied.

For the API key, use your file's real name (it looks like `AuthKey_ABC123.p8`):

```
base64 -i ~/Downloads/AuthKey_ABC123.p8 | pbcopy
```

## 5. Add the five secrets to GitHub

1. Open the akouo repository on GitHub.
2. Click **Settings**, then in the left column **Secrets and variables → Actions**.
3. Click **New repository secret**, type the name, paste the value, and click **Add secret**. Do
   this five times. Names must match exactly:

| Name | What to paste |
| --- | --- |
| `MAC_CERT_P12_BASE64` | The text from the first command in step 4 |
| `MAC_CERT_PASSWORD` | The password from step 2 |
| `APPLE_API_KEY_P8_BASE64` | The text from the second command in step 4 |
| `APPLE_API_KEY_ID` | The Key ID from step 3 |
| `APPLE_API_ISSUER` | The Issuer ID from step 3 |

Add all five. With only some of them, the build stops and lists the missing names. With none, it
still builds, but signed for one Mac only, and shows a warning.

Afterwards, delete the `.p12` and `.p8` files from Downloads, or move them somewhere private.

## 6. Run the build

1. On GitHub, click **Actions**, then **Build apps** in the left column.
2. Click **Run workflow**, choose the **main** branch, and click the green **Run workflow** button.
3. Wait. Apple's check usually takes a few minutes, sometimes much longer the first time.
4. A green tick on the **mac** job means the app is signed, notarized and checked. The download is
   under **Artifacts** at the bottom of the run's page.

If the **mac** job turns red, click it and open the step with the red cross. The last lines say what
went wrong. Send those lines to whoever helps you, but never the secrets themselves.

## 7. The first time you open the signed app

Your Mac sees the signed app as a new app, so once:

- It may ask for your Mac password to let akouo use its saved keys in the keychain. Click
  **Always Allow**. It should not ask again, including after updates. If akouo says a key is
  missing, type the key in again.
- It may ask again for **Microphone**, **Camera** and **Accessibility**. Allow them. It may also ask
  to let akouo control **System Events** (used to paste your words). Allow that too.
- If akouo is already switched on under **System Settings → Privacy & Security → Accessibility** but
  does not paste, select it, click **−**, and add it again with **+**.

Restart your Mac once and open akouo again. If nothing asks for a password, you are done.

Put this in the release notes, so the people using akouo know to expect the same questions.

## Automatic updates on the Mac

A Mac only lets an app replace itself with an update when the app is signed with a Developer ID.
So akouo's automatic updates on the Mac start working once the five secrets above are added: from
then on, each tagged release is signed, and the app installs the next one by itself. Builds made
before that only say that a new version is out and open the download page. **The first signed
release has to be installed by hand** (download the disk image and drag akouo to Applications, as
usual); every release after it arrives by itself.

## 8. After your first signed release: lock it in

A signed akouo only accepts an update that is signed the same way. If a later release were built
without the secrets (say they were deleted by mistake), every Mac would stop updating. Set this
once, so an unsigned build can never be released by mistake:

1. Open the akouo repository on GitHub, then **Settings → Secrets and variables → Actions**.
2. Choose the **Variables** tab (not Secrets) and click **New repository variable**.
3. Name: `MAC_RELEASES_SIGNED`. Value: `true`. Click **Add variable**.

From then on, a version tag whose Mac build is not signed stops with a message instead of
publishing. Builds without a tag are not affected.

## Later

The certificate lasts about five years. Apps already signed keep working after it expires, but new
builds need a new certificate: repeat steps 1, 2, 4 and 5.
