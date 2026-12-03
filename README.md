# GWIZA APP

GWIZA is a school-connected peer-support platform with an installable web/PWA client and a native Android client. Both connect to the same Supabase project.

## Deploy and configure

1. Copy `.env.example` to `.env.local` and set the Supabase project URL and public anon key. Keep `SUPABASE_SERVICE_ROLE_KEY` server-only; never add it to a `VITE_` or `EXPO_PUBLIC_` variable.
2. Apply any outstanding SQL migrations in `supabase/migrations/` in filename order. This workflow requires `202612030001_school_care_workflow.sql`, after `202611300005_account_security.sql`.
3. Configure Supabase Auth email confirmation to send a one-time code: in the **Confirm signup** email template, include `{{ .Token }}` (not only a confirmation-link variable). School registration verifies this code in the app.
4. On Vercel, add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the server-only `SUPABASE_SERVICE_ROLE_KEY`. The API helper accepts `SUPABASE_URL` / `SUPABASE_ANON_KEY` as server-side alternatives. Redeploy after adding or changing variables.
5. Joseph's existing administrator account is not created by this migration. On a new Supabase project only, provision the administrator with `npm run bootstrap:admin` and a private, temporary `ADMIN_PASSWORD`; do not rerun this on an existing account unless you intend to reset its password.

For local web development, run `npm install`, then `npm run dev`. The Vite server does not run `/api/` functions; use `vercel dev` to test those locally. The `.env.local` file is Git-ignored.

## Account workflows

- **Schools:** a participating school is selected from the searchable list, registers with its own email, and confirms with the emailed one-time code. A school may register only once. The school account creates and permanently deletes its student accounts.
- **Students:** there is no public student sign-up. The school creates a student login and shares the temporary credentials privately. Students can update their profile and password after signing in.
- **Psychologists:** Joseph creates verified psychologist accounts directly and shares the credentials privately. No invite code or verification email is used for these accounts. Psychologists can update their profiles and passwords.
- **Administrator:** the existing Joseph account manages schools and psychologists, records psychologist payments, reviews system-level analytics, and has a school Danger Zone for permanent deletion of the school and associated accounts. Configure `SUPABASE_SERVICE_ROLE_KEY` on Vercel for these protected account-management APIs.

## Care, privacy, and integrations

Daily reflections use original, non-diagnostic prompts. They are **not a Harvard assessment and have not been clinically validated**. Individual reflection answers remain private to the student; schools receive aggregate mood data only, with small groups and categories suppressed. GWIZA is a peer-support tool, not diagnosis, therapy, or emergency care.

Psychologists publish appointment times; students request an available time, which creates a private chat request. Psychologists can accept/decline, mark completed, and provide an HTTPS video-meeting URL. This is not a Google Calendar or Google Meet OAuth integration; links are entered manually.

## Web/PWA and Android

Deploy the Vite app to Vercel using the repository root. [vercel.json](./vercel.json) configures the build, static output, refresh fallback, and caching. For an APK download link on the website, set the optional `VITE_ANDROID_APK_URL` to the direct APK URL.

The PWA updates from the deployed site and can be installed from a supported desktop/mobile browser. Android is a separate native Expo app using the same Supabase backend; add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` as EAS build variables, then run `npm run mobile:apk`. Android releases are installed by installing the newer APK; they do not update automatically.

## Useful commands

- `npm test` — web TypeScript check
- `npm run build` — type-check and create the production web build
- `npm run bootstrap:admin` — bootstrap/reset the administrator only when intentionally provisioning a new project
- `npm run mobile:typecheck` — Android TypeScript check
- `npm run mobile:apk` — create an Android APK with EAS Build
- `.\scripts\publish-android-release.ps1` — build and publish an Android GitHub release
