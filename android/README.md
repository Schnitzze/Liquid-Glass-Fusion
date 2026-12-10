# Liquid Glass Fusion: Android example app

A native Kotlin app (`MainActivity`) that hosts the Fusion engine in a WebView. Android's WebView is Chromium, so the **WebGL2 engine** runs the full optics on the phone's GPU: Snell refraction, dispersion, Fresnel, rim light, liquid merge, draggable lens with inertia and a glass tab bar.

- `app/src/main/assets/index.html`: the app UI (backdrop canvas + glass elements).
- The engine file `dist/liquid-glass.js` is copied from the repo into the app at build time (`copyEngine` task), so nothing is duplicated.
- Assets are served through `WebViewAssetLoader` from `https://appassets.androidplatform.net`; the app needs no permissions.
- minSdk 26 (Android 8), targetSdk 35.

## Performance

- The backdrop is drawn once and declared static (`liveBackground: false`), so it is not re-uploaded every frame.
- The engine now draws **only when something changed** (idle = zero GPU work) and, while glass moves over a static backdrop, reuses the blurred scene and renders a single pass per frame.
- Render resolution is capped at 1.5x and drops automatically (down to 55 %) if frames take longer than ~24 ms.

## Design

The UI reproduces the iOS 26 Control Center look: firm glass tiles with a thin lensing rim, a flat vibrant interior, no jelly and no press zoom (`preset: 'apple'`, `jelly: 0`, tab bar `firm: true`). There is exactly one setting, **Glass opacity**, a slider whose thumb is itself a glass capsule; it drives blur (`frost`) and the adaptive veil together. Icons are original SVGs; no Apple UI kit or SF Symbols files are used (they are licensed for Apple-platform mockups only).

## Get the APK without installing anything

1. Open the repo on GitHub → **Actions** → **android-apk** → latest run (or **Run workflow**).
2. Download the artifact `LiquidGlass-debug-apk` (a zip containing `app-debug.apk`), unzip it on the phone and open the APK. Allow "install unknown apps" for your file manager or browser when asked.

## Build locally

Needs JDK 17, the Android SDK and Gradle ≥ 8.9:

```sh
gradle -p android assembleDebug      # → android/app/build/outputs/apk/debug/app-debug.apk
```

Or open the `android/` folder in Android Studio and press Run.

## Use it in your own app

Copy `dist/liquid-glass.js` into your assets, load it in a WebView through `WebViewAssetLoader` (ES modules and `file://` do not mix, so use the UMD file as here), and call `LiquidGlass.create({ background: canvas })`. Glass over a canvas, image or video uses the WebGL2 engine; glass over live HTML needs Chromium's SVG backdrop filter, which is less reliable inside WebView.
