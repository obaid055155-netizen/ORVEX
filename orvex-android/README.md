# ORVEX Android (Native)

Independent Android-native project. It does not replace the legacy React/Express/Capacitor application.

## Implemented first slice

- Kotlin + Jetpack Compose application shell with Arabic UI.
- Local Room database named `orvex_local.db`.
- Customer create/list/delete.
- Product create/list/delete.
- Dashboard counts driven by Room Flows.
- Product prices stored as integer minor units.
- Explicit Arabic RTL layout direction.
- Validated money parsing (Arabic-Indic digits and Arabic decimal separator; rejects more than two fractional digits).
- Room schema export configured for future reviewed migrations.
- Unit tests covering money parsing and invalid input.

## Build requirements

- JDK 17.
- Android SDK Platform 36 and Build Tools 36.x.
- Gradle 8.13.
- Android Studio with Kotlin and Compose support for IDE previews.

## Build

From this directory:

```bash
gradle testDebugUnitTest
gradle assembleDebug
```

Expected debug APK: `app/build/outputs/apk/debug/app-debug.apk`.

## Scope boundary

This is the first functional vertical slice, not a commercially complete accounting system. It does not yet implement authentication, tenant isolation, accounting postings, invoices, stock movements, backups, cloud sync, roles, tax compliance, or production release signing. Those must be implemented and tested before commercial use. The current build is an engineering baseline only; a successful CI run and APK artifact are required before installation.
