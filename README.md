# GWIZA APP

GWIZA is a school-connected peer-support platform with an installable web/PWA client and a native Android client. Both connect to the same Supabase project.

## Deploy and configure

1. Copy `.env.example` to `.env.local` and set the Supabase project URL and public anon key. Keep `SUPABASE_SERVICE_ROLE_KEY` server-only; never add it to a `VITE_` or `EXPO_PUBLIC_` variable.
2. Apply outstanding SQL migrations in `supabase/migrations/` in filename order. This workflow requires `202612030001_school_care_workflow.sql` through `202612030005_school_approval_role_guard.sql`, after `202611300005_account_security.sql`.
3. On Vercel, add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the server-only `SUPABASE_SERVICE_ROLE_KEY`. The API helper accepts `SUPABASE_URL` / `SUPABASE_ANON_KEY` as server-side alternatives. Redeploy after adding or changing variables.
4. Joseph's existing administrator account is not created by these migrations. On a new Supabase project only, provision the administrator with `npm run bootstrap:admin` and a private, temporary `ADMIN_PASSWORD`; do not rerun this on an existing account unless you intend to reset its password.

For local web development, run `npm install`, then `npm run dev`. The Vite server does not run `/api/` functions; use `vercel dev` to test those locally. The `.env.local` file is Git-ignored.

## Account workflows

- **Schools:** a participating school submits its name, contact email, and chosen password. Its account is created without sending an email, but remains blocked until the GWIZA administrator verifies the requester using a known school contact and approves the request in the admin portal. Approved schools can then sign in and manage their student accounts. No SMTP provider or confirmation email template is required.
- **Students:** there is no public student sign-up. The school creates a student login and shares the temporary credentials privately. Students can update their profile and password after signing in.
- **Psychologists:** Joseph creates verified psychologist accounts directly and shares the credentials privately. No invite code or verification email is used for these accounts. Psychologists can update their profiles and passwords.
- **Administrator:** the existing Joseph account reviews school requests, manages schools and psychologists, records psychologist payments, reviews system-level analytics, and has a school Danger Zone for permanent deletion of the school and associated accounts. School approval is a manual identity check by Joseph using a trusted contact channel; an email address entered on the form is not itself proof of identity. Configure `SUPABASE_SERVICE_ROLE_KEY` on Vercel for these protected account-management APIs and server-side school account creation.

Migration `202612030004_server_provisioning_intents.sql` authorizes server-created accounts with a single-use ticket stored in a table inaccessible to browser roles. The API inserts that ticket before creating the Auth user, and the database trigger verifies and consumes it. Migration 003's `app_metadata` marker is not usable inside the Auth insert trigger because Supabase applies that metadata after the insert. Apply migration 004 before relying on server-created school, student, psychologist, or administrator accounts.

### If school registration still fails

The API returns a reference ID for a Supabase auth-trigger failure; match it to the Vercel function log entry. In Supabase SQL Editor, check which trigger is attached to `auth.users` and whether its function uses the provisioning-intent table:

```sql
select
  t.tgname,
  pg_get_triggerdef(t.oid) as trigger_definition,
  position('gwiza_server_provisioning_intents' in pg_get_functiondef(t.tgfoid)) > 0 as uses_provisioning_intents
from pg_trigger t
where t.tgrelid = 'auth.users'::regclass
  and not t.tgisinternal;
```

If `uses_provisioning_intents` is false for `on_auth_user_created_gwiza`, apply migration 004. If it is true and registration still fails, inspect the Supabase Auth/Postgres logs at the request time for the trigger's database exception.

## Care, privacy, and integrations

Students complete one daily pause that combines a five-choice mood check-in with ten short structured reflection prompts, instead of separate daily forms. Prompts are original and non-diagnostic; they are **not a Harvard assessment and have not been clinically validated**. Individual reflection answers remain private to the student; schools receive aggregate mood data only, with small groups and categories suppressed. GWIZA is a peer-support tool, not diagnosis, therapy, or emergency care.

Psychologists publish appointment times; students request an available time, which creates a private chat request. Psychologists can accept/decline, mark completed, and provide an HTTPS video-meeting URL. This is not a Google Calendar or Google Meet OAuth integration; links are entered manually.

## Web/PWA and Android

Deploy the Vite app to Vercel using the repository root. [vercel.json](./vercel.json) configures the build, static output, refresh fallback, and caching. The Android download button serves the versioned APK directly from `/downloads/Gwiza-v15.0.0.apk`; set `VITE_ANDROID_APK_URL` only to override that default with another direct APK URL.

The PWA updates from the deployed site and can be installed from a supported desktop/mobile browser. Android is a separate native Expo app using the same Supabase backend; add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` as EAS build variables, then run `npm run mobile:apk`. Android releases are installed by installing the newer APK; they do not update automatically.

## Useful commands

- `npm test` — web TypeScript check
- `npm run build` — type-check and create the production web build
- `npm run bootstrap:admin` — bootstrap/reset the administrator only when intentionally provisioning a new project
- `npm run mobile:typecheck` — Android TypeScript check
- `npm run mobile:apk` — create an Android APK with EAS Build
- `.\scripts\publish-android-release.ps1` — build and publish an Android GitHub release
