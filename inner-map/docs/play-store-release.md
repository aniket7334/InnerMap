# InnerMap: publishing on Google Play

_How to build a signed release, test it on a phone, and get InnerMap onto the Play Store._
_Testing during development (debug builds, live reload) is in [MOBILE_TESTING_GUIDE.md](MOBILE_TESTING_GUIDE.md)._

---

## 0. Expo is not needed

InnerMap is a **Capacitor** app: the React web app runs inside a real native Android app. Expo is a
toolkit for React Native apps; moving to it would mean rewriting the map, the 3D Earth and the whole
offline system. Google Play only needs one file from us: a signed **Android App Bundle (`.aab`)**,
built with Gradle on this PC. This guide makes that file.

---

## 1. What is already set up

| | |
|---|---|
| Capacitor | **8** (was 6) |
| Target SDK | **36 (Android 16)**. Play requires 36 for new apps and updates since 31 Aug 2026 |
| Minimum Android | 7.0 (API 24) |
| App ID | `com.innermap.app` (permanent once uploaded: it can never change) |
| Version | `1.0.N` / version code `N`, where N = number of git commits. **Commit before every Play build**, so each upload has a higher code than the last |
| Java | JDK 21 in `D:\Android\jdk-21.0.13.1+2` (Capacitor 8 needs 21) |
| Android SDK | platform 36 + build-tools 36 in `D:\Android\sdk` |
| Release signing | read from `frontend\android\keystore.properties` (git-ignored); see step 2 |
| Release build | `frontend\scripts\build-release.ps1`, see step 3 |
| Edge-to-edge (Android 15+) | handled by Capacitor's SystemBars plugin (`env(safe-area-inset-*)` in the CSS) |

---

## 2. Create your upload key (once)

Google Play uses **Play App Signing**: Google keeps the key that signs the app on users' phones, and
you sign each upload with your own **upload key**. Create it once:

```powershell
& "D:\Android\jdk-21.0.13.1+2\bin\keytool.exe" -genkeypair -v -keystore D:\Android\innermap-upload.jks -alias innermap -keyalg RSA -keysize 2048 -validity 10000
```

It asks for a password (twice) and your name/organisation. Then create the file
`D:\InnerMap\inner-map\frontend\android\keystore.properties` (it is git-ignored) with:

```properties
storeFile=D:/Android/innermap-upload.jks
storePassword=YOUR_PASSWORD
keyAlias=innermap
keyPassword=YOUR_PASSWORD
```

**Back up `innermap-upload.jks` and the password** somewhere safe (a password manager plus a USB
stick). If you lose the upload key, Google can reset it, but it takes days. **Never commit the key or
`keystore.properties` to git, and never paste the password into chats or files other than this one.**

---

## 3. Build the release

```powershell
cd D:\InnerMap\inner-map\frontend
```
```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-release.ps1
```

It builds the web app for Android, then:

| File | Use |
|---|---|
| `frontend\android\app\build\outputs\bundle\release\app-release.aab` | **Upload this to Play** |
| `frontend\android\app\build\outputs\apk\release\app-release.apk` | Install on a test phone (step 4) |

Without `keystore.properties` the script still works, but the files are **unsigned**: fine to check
the build, refused by Play.

---

## 4. Test the release on a phone before uploading

The release APK is signed with a **different key** from the debug APK, so Android will not install
it over the debug app. Uninstall the debug app first (this **deletes its downloaded maps and settings**),
then install the release:

```powershell
D:\Android\sdk\platform-tools\adb.exe uninstall com.innermap.app
```
```powershell
D:\Android\sdk\platform-tools\adb.exe install D:\InnerMap\inner-map\frontend\android\app\build\outputs\apk\release\app-release.apk
```

Check on the phone, ideally also on an **Android 15 or 16** phone (they draw the app edge-to-edge):

| Check | Expected |
|---|---|
| First start | Earth opens; the header is below the status bar, the bottom bar above the gesture bar |
| Sign up / log in | Works against the hosted server (Render) |
| Download a map + road data | Offline maps lists it; Storage shows its size |
| Airplane mode, reopen | The downloaded map opens at your GPS position |
| Offline search and directions | Results and a route from the downloaded data; Start navigation speaks |
| Voice search (mic) | Asks for microphone permission once, then fills the search |
| Location permission | Asked on first use; "Not now" leaves the app usable |
| Delete a map, Clean up storage | The map is gone; Storage shows 0 B |
| Light / dark, text size (Settings) | Applied at once and kept after a restart |
| Swipe between tabs, More sheet, Account | As in the debug app |

---

## 5. Account deletion, privacy policy, password reset and reviewer access

These are built into the app. Switch them on as follows **before** submitting:

| What | Where | Play Console field |
|---|---|---|
| Privacy policy | `https://inner-map-mu.vercel.app/privacy-policy` (also linked from Log in, Create account, Settings → About, Account → Privacy) | App content → **Privacy policy** |
| Delete account in the app | Account → Privacy → **Delete account** (type DELETE to confirm). Deletes the account and everything saved with it on the server, then clears InnerMap's data on the phone | App content → **Data deletion** → "in the app" |
| Delete account on the web | `https://inner-map-mu.vercel.app/delete-account` (log in, then confirm) | App content → **Data deletion** → web link |
| Forgot password | Log in → **Forgot password?** → an email with a link to `/reset-password` (works for 1 hour, once) | - |

**a) Settings on the hosted server (Render → your service → Environment).** Password reset needs email:

| Variable | Value |
|---|---|
| `APP_URL` | the website address, e.g. `https://inner-map-mu.vercel.app` (the link in the email opens it) |
| `SMTP_HOST` | e.g. `smtp.gmail.com` |
| `SMTP_PORT` | `465` for Gmail |
| `SMTP_USER` | the sending address, e.g. your Gmail address |
| `SMTP_PASS` | for Gmail an **app password** (Google Account → Security → 2-Step Verification → App passwords), not your normal password |
| `MAIL_FROM` | optional; defaults to `SMTP_USER` |

Without `SMTP_HOST`, "Forgot password" answers "not available yet" on the live server (on this PC it prints the
reset link in the backend log instead). Optionally set `VITE_CONTACT_EMAIL` (on Vercel, and in
`frontend/.env.android` for the app) to show a contact address in the privacy policy.

**b) Push and deploy.** The new server routes (`/api/auth/forgot-password`, `/api/auth/reset-password`,
`/api/auth/account`) only work in the app once the backend is deployed (push to GitHub; Render and Vercel deploy
from it).

**c) Reviewer login.** Create the account Google's reviewers use. Run it on this PC with the backend's `.env`, which
points at the live database. Choose your own password; it is not saved in any file:

```powershell
cd D:\InnerMap\inner-map\backend
```
```powershell
node scripts/create-reviewer.js play-review@your-domain.com THE_PASSWORD
```

Put the same email and password in Play Console → App content → **App access**. Running it again resets the password.

**d) Server awake for review.** A free Render server sleeps after 15 minutes. The GitHub workflow
`.github/workflows/keep-server-awake.yml` pings `/api/health` every 10 minutes once it is pushed (GitHub → Actions
shows its runs; GitHub pauses scheduled workflows after 60 days without commits). A paid Render plan does not sleep.

**e) Google sign-in.** Google blocks its web sign-in inside app WebViews, so the Android app hides "Continue with
Google"; email and password work. The website keeps the Google button.

---

## 6. Google Play Console: step by step

1. **Developer account**: <https://play.google.com/console>. One-time US$25 fee and identity
   verification (ID document; can take a few days).
2. **Create app**: name *InnerMap*, default language, **App**, **Free**, accept the declarations.
3. **App content** (left menu → Policy → App content). Answer every section:
   - Privacy policy: the URL from section 5.
   - Ads: *No*.
   - App access: *All or some functionality is restricted*. Add the test login.
   - Content rating: fill the questionnaire (a maps/navigation app with no user-to-user content
     usually gets *Everyone*).
   - Target audience: 13+ or 18+ (not children).
   - **Data safety**: see the table below.
   - Government app, financial features, health: *No*.
4. **Store listing** (Grow → Store presence → Main store listing):
   - App name (30 characters), short description (80), full description (4000).
   - App icon **512×512 PNG**, feature graphic **1024×500**, **2 to 8 phone screenshots**
     (the screenshots taken during development are a good start).
   - Category: *Maps & Navigation*. Contact email.
5. **Testing track first** (Test and release → Testing):
   - **Internal testing**: up to 100 testers by email, available within minutes. Upload the `.aab`
     here first. On the first upload Play asks you to enrol in **Play App Signing**: accept.
   - **Closed testing**: a **new personal developer account** must run a closed test with at least
     **12 testers opted in for 14 days in a row** before it can apply for production. Organisation
     accounts don't have this rule. Check the exact numbers shown in your Console.
6. **Production** (Test and release → Production → Create new release): upload the `.aab`,
   write release notes, choose countries, **Send for review**. The first review usually takes a few
   days.

### Data safety answers (as the app works today)

| Data | Collected? | Shared? | Why | Notes |
|---|---|---|---|---|
| Name, email | Yes | No | Account management | Stored on InnerMap's server |
| Password | Stored as a hash only | No | Account management | |
| Precise location | Yes | No | App functionality | Saved places go to the server; GPS travel history stays on the device unless the user turns on "Back up GPS points" |
| Approximate location | Yes | Yes, to weather/search services | App functionality | Map centre sent to Open-Meteo, OpenStreetMap Nominatim, Wikipedia for weather, search and photos |
| Audio (voice search) | Processed, not stored | Yes, to Google speech services | App functionality | Android's speech recognizer |
| Photos (travel notes) | On device only | No | App functionality | Mark as *not collected* if they never leave the phone |

Data is **encrypted in transit** (HTTPS). Users **can request deletion**, which needs the account
deletion from section 5.

---

## 7. Every update after that

1. Make the changes and **commit** (the version code comes from the commit count).
2. Run `scripts\build-release.ps1`.
3. Test the release APK (step 4).
4. Play Console → the track (internal → closed → production) → Create new release → upload the
   `.aab` → Review → Roll out.

---

## 8. Troubleshooting

| Problem | Fix |
|---|---|
| "Version code N has already been used" | Commit something, then build again (N = commit count) |
| "You uploaded an APK or Android App Bundle that was signed in debug mode" | `keystore.properties` is missing or wrong; the script warns when it is missing |
| "Your app currently targets API level 34" | You uploaded an old build; rebuild with this setup (target 36) |
| `JDK 21 not found` | Pass `-JavaHome` to the script, or set `JAVA_HOME` |
| "App not installed" on the phone | The installed app has a different key (debug vs release): uninstall it first |
| The first Gradle build is slow | It downloads Gradle 8.14.3 and libraries once (about 10 minutes); later builds take under a minute |
