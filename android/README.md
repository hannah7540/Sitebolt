# SiteBolt Android release (updatable sideload APK)

The Capacitor shell (`com.sitebolt.app`) loads the live web app from
`https://app.site-bolt.com.au`, but native package updates still require a new
APK. Workers download it from [site-bolt.com.au/download](https://www.site-bolt.com.au/download)
(`public/sitebolt.apk`).

The Android app is sandboxed to the **worker dashboard** (plus auth, onboarding,
SWMS/ITC/pre-start worker flows). Admin, organisation, accounts, and other
full-site routes are blocked in Capacitor via `src/lib/native-app-paths.ts`
and the auth proxy — desktop/browser remains unchanged.

**Important:** remove `public/**/*.apk` before `npx cap sync android`. Capacitor
copies `webDir` (`public/`) into the APK assets; leaving the download APK there
embeds it and balloons the package. Copy the signed release APK into `public/`
only **after** `assembleRelease`.

## Persistent signing (required for in-place updates)

Android only installs an update over an existing app when the **applicationId**
and **signing certificate** match.

1. Create a release keystore once (do not regenerate per build):

   ```bash
   keytool -genkeypair -v -keystore sitebolt-release.jks -alias sitebolt \
     -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Copy `keystore.properties.example` → `keystore.properties` and fill passwords.
   Both `*.jks` / `*.keystore` and `keystore.properties` are gitignored under
   `android/`.

3. Keep the keystore backed up securely (password manager / encrypted backup).
   Losing it forces a new `applicationId` or uninstall for every device.

`app/build.gradle` loads `android/keystore.properties` and signs the `release`
build type with V1–V3 signing when that file exists.

## Versioning

| File | Purpose |
|------|---------|
| `android/version.properties` | `VERSION_CODE` / `VERSION_NAME` baked into the APK |
| `public/android-version.json` | Latest published build for the in-app update check |

On every APK release:

1. Increment `VERSION_CODE` by at least `1` in `version.properties`.
2. Set a new `VERSION_NAME` (e.g. `1.0.5`).
3. Mirror the same numbers (and download URL) in `public/android-version.json`.
4. Build the release APK and replace `public/sitebolt.apk` (and
   `public/downloads/sitebolt.apk` if used).
5. Deploy the web app so devices can fetch the updated JSON.

## Build a release APK

From the repo root (after `npm run build` as needed):

```bash
# Do not leave previous APKs under public/ during sync
Remove-Item public/sitebolt.apk, public/downloads/sitebolt.apk -ErrorAction SilentlyContinue

npx cap sync android
cd android
./gradlew assembleRelease
cd ..

Copy-Item android/app/build/outputs/apk/release/app-release.apk public/sitebolt.apk
Copy-Item android/app/build/outputs/apk/release/app-release.apk public/downloads/sitebolt.apk
```

Output: `android/app/build/outputs/apk/release/app-release.apk`.

## In-app update prompt

On Android native launch/resume, the web shell fetches
`/android-version.json` (with cache busting). If `versionCode` is greater than
the installed build, workers see an **Update Available** dialog that opens
`downloadUrl`. Offline / unreachable checks fail silently and never block the app.
