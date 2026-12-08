# InnerMap — Testing on a real phone

_How to build InnerMap as a real Android app, put it on a phone, test changes live (like Expo Go),
and give updates to testers._

---

## 1. Should InnerMap use Expo?

**No — InnerMap is already a real native Android app, built with Capacitor.**

| | Expo (React Native) | Capacitor (what InnerMap uses) |
|---|---|---|
| Runs | Native React Native components | The existing React web app inside a native Android app |
| InnerMap's code | **Would need a rewrite**: Leaflet maps, the CesiumJS 3D Earth, IndexedDB offline storage, Web Workers (offline routing, search index), the service worker | Used **as it is** - one code base for the website and the app |
| Native features | Expo modules | Capacitor plugins + InnerMap's own Android code (airplane mode, notifications, Location settings, voice) |
| Live testing on a phone | Expo Go app | **Capacitor live reload** (section 3) - same idea |
| Updates for testers | EAS Update | Firebase App Distribution / Play Console (section 4) |

Moving to Expo would mean rebuilding the map, the 3D Earth and the whole offline system in React
Native - months of work for no gain. Everything Expo would give (a real app, live testing on the
phone, updates for testers) InnerMap can do now, as below.

---

## 2. Build the app and install it (the normal way)

### On the PC (Windows, this machine)
Everything is already installed on `D:\Android` (Java 17, Android SDK 34, Gradle).

```powershell
cd D:\InnerMap\inner-map\frontend; npm run build:android
```
```powershell
D:\Android\build-apk.cmd
```
The APK is `frontend\android\app\build\outputs\apk\debug\app-debug.apk` (also copied to
`Downloads\InnerMap-debug.apk`). The build log is `D:\Android\build.log`.

**Version numbers:** every build gets the version **1.0.N**, where N = the number of git commits
(for example 1.0.68). Android shows it in Settings → Apps → InnerMap, so you always know which
build is on the phone. Commit before building to get a new number.

### Put it on the phone - option A: copy the file
1. Send `InnerMap-debug.apk` to the phone (USB cable, Google Drive, WhatsApp to yourself…).
2. Open it on the phone → allow "Install unknown apps" for that app once → **Install** (or **Update**).

### Option B: one command over USB (faster for every update)
1. On the phone: **Settings → About phone → tap "Build number" 7 times** (Developer options on).
2. **Settings → System → Developer options → USB debugging: on.**
3. Connect the phone by USB, and tap **Allow** on the phone's "Allow USB debugging?" question.
4. On the PC:
   ```powershell
   D:\Android\install-apk.cmd
   ```
   It lists the phone and installs the latest APK **as an update** - downloaded maps, saved places
   and travel history stay on the phone.

---

## 3. Live testing on the phone - like Expo Go

The app on the phone loads its code **from this PC**. Save a file and the phone shows the change in
a second or two - no APK rebuild. GPS, offline mode and the native features all work, because it is
the real InnerMap app.

1. Phone connected by USB with USB debugging on (section 2, option B).
2. On the PC:
   ```powershell
   D:\Android\live-reload.cmd
   ```
   - It opens a second window with the **dev server** (port 5190 - port 5173 is used by another
     project on this PC). Keep that window open.
   - It builds and installs a live-reload version of InnerMap and opens it on the phone.
3. Edit the code in `D:\InnerMap\inner-map\frontend\src` and save → the phone updates.
4. **When you are done:** close the dev server window, then rebuild the normal app so it uses its
   own files again (and works offline):
   ```powershell
   cd D:\InnerMap\inner-map\frontend; npm run build:android
   ```
   ```powershell
   D:\Android\build-apk.cmd
   ```
   ```powershell
   D:\Android\install-apk.cmd
   ```

How it works: the phone reaches `http://localhost:5190` through the USB cable (`adb reverse`), and
Android treats localhost as secure, so GPS works. The dev server passes `/api`, `/tiles` and
`/globe-data` on to the hosted server (Render) - settings in `frontend/.env.live`. To use the backend
on this PC instead, set `DEV_PROXY_TARGET=http://localhost:5000` there and start the backend.

Limits of live reload: the phone needs the PC (no offline-start test - use the normal APK for
offline tests); a change in **Android code** (`android/…/*.java`, `AndroidManifest.xml`) needs a full
rebuild (run `live-reload.cmd` again).

---

### 3b. Live testing over Wi-Fi (no cable)

Same live reload, without the USB cable. **Expo Go itself cannot open InnerMap** - Expo Go only runs
React Native apps; InnerMap's own live-reload app (above) is its Expo Go.

**Needs:** phone and PC on the **same Wi-Fi** (this PC: 192.168.0.94 on "MEKA"), phone screen on.

1. **Connect over Wi-Fi** - on the PC:
   ```powershell
   D:\Android\wifi-connect.cmd
   ```
   - **Choice 1 - cable once (quickest):** plug the phone in by USB first, choose 1, then unplug.
     (Android forgets this when the phone restarts - run it again then.)
   - **Choice 2 - no cable (Android 11+):** on the phone open **Settings → Developer options →
     Wireless debugging → on → "Pair device with pairing code"**. Type the address shown under the
     code (e.g. `192.168.0.105:37123`) and then the 6-digit code into the PC window. Then type the
     address from the main Wireless debugging screen (e.g. `192.168.0.105:41235`).

   At the end it prints the phone's Wi-Fi address, e.g. `192.168.0.105:5555`.
2. **Start live reload on that phone:**
   ```powershell
   D:\Android\live-reload.cmd --target 192.168.0.105:5555
   ```
   Use the address `wifi-connect.cmd` printed. Edit and save code - the phone updates over Wi-Fi.
3. **Install a normal APK over Wi-Fi:**
   ```powershell
   D:\Android\install-apk.cmd 192.168.0.105:5555
   ```

The phone still opens the app as `http://localhost:5190` (adb carries it over Wi-Fi), so GPS keeps
working. Live reload over Wi-Fi is a little slower to start than USB.

**If it does not connect** ("cannot connect", "unreachable"):
- Phone and PC really on the same Wi-Fi (not phone on mobile data / a guest network).
- Phone screen on and unlocked; Wi-Fi not switched to "battery saver" sleep.
- Some routers block devices from talking to each other ("AP isolation" / "client isolation") - turn
  it off in the router, or use the **phone's hotspot**: connect the PC to the phone's hotspot and run
  `wifi-connect.cmd` again.
- Windows asks to allow `adb.exe` through the firewall - allow it on private networks.

## 4. Giving the app to testers, with updates

The debug APK is signed with a **debug key that exists only on this PC**. Updates install fine
while you build here, but an APK built on another computer cannot update it (the phone says
"App not installed" - uninstalling would delete the downloaded maps). For testers, sign with a
**release key** you keep safe.

### 4a. Create the release key (once - keep it secret)
```powershell
& "D:\Android\jdk-17.0.21.1+2\bin\keytool.exe" -genkeypair -v -keystore D:\Android\innermap-release.jks -alias innermap -keyalg RSA -keysize 2048 -validity 10000
```
It asks for a password and your name. **Back up `innermap-release.jks` and the password** - without
them, no future update can replace the installed app. Never commit the key or the password to git.

The release build then needs a `signingConfigs` block in `android/app/build.gradle` that reads the
key's path and password from environment variables, so no secret is stored in the project. This is
not set up yet - it is the next step when you are ready to share the app with testers.

### 4b. Share it - choose one
| Way | Cost | How testers get updates |
|---|---|---|
| **Firebase App Distribution** | Free | Testers get an email / the App Tester app; each new build shows as an update |
| **Google Play Console - internal testing** | One-time US$25 developer account | Testers install from the Play Store; updates arrive like any Play app. Also the path to publishing |
| Send the signed APK file | Free | Testers install the new file over the old one |

### 4c. Instant updates without a new APK (later, optional)
Most InnerMap changes are in the web code. Tools such as **Capgo** (Capacitor live updates) can push a
new web bundle to installed apps, which download it on the next start - like Expo's EAS Update.
Changes to Android code still need a new APK.

---

## 5. What to test on the phone

| Feature | How to test |
|---|---|
| Start online | Earth opens as a **satellite globe** |
| Download a map | Download area → a small area with road data → "Ready offline" |
| Start offline | Airplane mode on, Location on → reopen InnerMap → it opens the **downloaded map** at your GPS |
| Offline directions | Offline: Directions between two places in the map → **Offline route**, Start navigation, voice |
| Airplane mode reminder | Airplane mode on with InnerMap open → pop-up; with InnerMap in the background → notification |
| Flight reminder | On a real flight only: appears after take-off (250+ km/h) |
| Travel history | Account → Privacy → Record on → travel with GPS on → Account → Travel history |
| Notes and photos | Open a route or place → add a note and a photo (camera or gallery) |
| GPS Stop stays off | Stop GPS → close the app fully → reopen → GPS still off |

---

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| `install-apk.cmd` shows no phone | Use a data USB cable (not charge-only), set USB mode to "File transfer", accept "Allow USB debugging" on the phone, try another port |
| "App not installed" | The installed app was signed with a different key (built on another PC, or debug vs release). Uninstall it first - this deletes its downloaded maps |
| Live reload shows a white page | The dev server window is closed or still starting - start `live-reload.cmd` again |
| Live reload: "port 5190 is in use" | An old dev server is still running - close its window |
| No notification for airplane mode | Android 13+: allow notifications for InnerMap (Settings → Apps → InnerMap → Notifications) |
| Build fails | Read `D:\Android\build.log`; close Chrome and other heavy apps if memory runs out |
