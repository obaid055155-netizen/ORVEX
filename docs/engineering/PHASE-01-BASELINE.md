# ORVEX — Phase 01 Baseline Audit

Date: 2027-01-01
Target repository: `obaid055155-netizen/ORVEX`
Base branch: `main`
Base commit: `2b4dd1e5b305051c69b58545e84b5666bd545e8d`
Working branch: `orvex-native-android`
Safety branch: `backup/main-before-native-20270101`

## 1. Safety and repository state

- Created `backup/main-before-native-20270101` at the exact base commit above.
- Created `orvex-native-android` at the same base commit.
- No files on `main` were changed.
- No production database or user data was opened or modified.
- The first implementation work must remain on `orvex-native-android`.

## 2. Verified repository facts

- Repository default branch is `main`.
- Latest inspected commit: `2b4dd1e5b305051c69b58545e84b5666bd545e8d`.
- Recursive Git tree contains 339 entries and was not marked truncated by GitHub.
- `package.json` identifies a React 19 / TypeScript / Vite project with Express, better-sqlite3 and Capacitor 9 dependencies.
- `src/App.tsx` imports and composes React feature views.
- `android/app/src/main/java/com/orvex/erp/MainActivity.java` is present; no Kotlin source file exists anywhere in the inspected Git tree.
- No Room database, Room DAO or Room entity source exists in the inspected Git tree.
- Android module applies the Capacitor Android project and Cordova plugin project.
- Android manifest currently sets `android:usesCleartextTraffic="true"` and `android:allowBackup="true"`.
- Android app module currently has `minifyEnabled false` in the release build type.
- Android debug workflow runs npm install/build, Capacitor sync and Gradle assembleDebug. It does not run the declared `npm run lint` or `npm test` scripts before packaging.
- The workflow permits an empty API base URL and emits a warning rather than failing the build.
- Git tree includes tracked files under `android/.gradle/`; generated Gradle cache files should not be committed in the native project.

## 3. Screen inventory baseline

- `ORVEX_PROGRESS.md` reports 143 catalog screens, with 3 POS screens intentionally disabled.
- The same file reports 94 screens completed at server/build level and 46 active screens remaining (the file's headline also says 49 remaining including 3 disabled).
- The progress file explicitly notes that many marked screens have not been interactively tested in browser/mobile.
- These are progress-document claims, not independently verified screen-completion results.
- Full reconciliation remains required across `ORVEX_PROGRESS.md`, `src/shared/catalog.ts`, `src/App.tsx`, feature components, API routes and tests.

## 4. Immediate risks to verify

1. Tenant isolation for every foreign identifier in every write path, especially cash sales and `partyId`.
2. API-key scope enforcement and separation between sales, inventory, accounting, payroll and supplier/customer reads.
3. Actual database constraints, including foreign keys, unique constraints and check constraints, across the complete schema and migrations.
4. Atomic posting of documents, journal entries, payments and stock movements.
5. Money precision and consistency between legacy `REAL` columns and minor-unit migration code.
6. Offline outbox idempotency, retries, conflict handling and crash recovery.
7. Backup encryption, integrity validation and tested restore.
8. Android cleartext network policy, backup exclusions and release signing.
9. Existing CI failure details and reproducible Android build status.

No item above is declared fixed or fully proven by this baseline note.

## 5. Next execution sequence

1. Reconcile the full screen catalog against actual components and route/API behavior.
2. Read the complete schema and migration history; map all tables, indexes and constraints.
3. Trace authentication, tenant scoping and permission checks for all API routes.
4. Run the repository's existing checks in an isolated environment when available; record exact commands and outputs.
5. Implement security fixes on this branch with regression tests.
6. Build the independent native Android project under `orvex-android/`; do not replace or delete the legacy React/Capacitor project.
7. Add native CI and verify a real debug APK before claiming a successful build.

## 6. Evidence links

- Repository: https://github.com/obaid055155-netizen/ORVEX
- Base commit: https://github.com/obaid055155-netizen/ORVEX/commit/2b4dd1e5b305051c69b58545e84b5666bd545e8d
- Screen progress: https://github.com/obaid055155-netizen/ORVEX/blob/main/ORVEX_PROGRESS.md
- Android workflow: https://github.com/obaid055155-netizen/ORVEX/blob/main/.github/workflows/android-debug-apk.yml
- Android manifest: https://github.com/obaid055155-netizen/ORVEX/blob/main/android/app/src/main/AndroidManifest.xml
