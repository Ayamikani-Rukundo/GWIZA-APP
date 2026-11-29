# GWIZA

GWIZA is a peer-support space for the Isomo Academy community. The web client is a responsive TypeScript app and installable PWA; the Android client is a separate React Native/Expo app. Both use the same Supabase project and role-protected database.

## Run the web app

1. Add your Supabase project URL and **anon/public** key to the root `.env.local` file. Keep `SUPABASE_SERVICE_ROLE_KEY` server-side; never add a `VITE_` prefix to it.
2. Run the migrations in `supabase/migrations/` in filename order in the Supabase SQL editor. If you have already run `202611300001_gwiza_initial.sql`, run the new `202611300002_chat_rls_hardening.sql` migration next.
3. Set `SUPABASE_SERVICE_ROLE_KEY` and `ADMIN_PASSWORD` in `.env.local`, then run `npm run bootstrap:admin`. This creates or safely provisions the Isomo administrator account using Supabase Auth. Change the initial password after the first sign-in.
4. Run `npm run dev` and open the local address Vite prints.

The provided `.env.local` is ignored by Git. `.env.example` lists the required variables without credentials.

There are currently no Supabase Edge Functions to deploy. Psychologist invitations, chat access, and aggregate reports use database functions and row-level security; administrator bootstrap runs locally through `npm run bootstrap:admin`.

## Accounts and privacy

Community sign-up roles are self-selected. Psychologist access requires a one-use invitation issued by the administrator and can optionally be locked to a specific email. Administrator privileges can only be provisioned by the trusted bootstrap script. The SQL migration enables row-level security for accounts, messages, journals, mood check-ins, groups, and invitations.

Anonymous-circle messages are stored without a sender ID. The journal and personal check-in notes are private to the account owner. Admin school reports include aggregated data only; schools with fewer than five participating members and mood buckets with fewer than five responses are suppressed. A school's total and average are also withheld whenever any mood bucket is suppressed, to prevent deriving a small category by subtraction. Reports never return individual check-ins or notes. GWIZA is a peer-support tool, not diagnosis, therapy, or emergency care.

## Desktop and Android

Deploy the web app to an HTTPS host (for example Vercel). The PWA updates from the deployed site; desktop users can install it from their supported browser's install control. Set `VITE_ANDROID_APK_URL` in the web deployment environment to the published APK release URL to enable the landing-page download.

The native Android source is under `mobile/`. It uses its own mobile layouts and stores Supabase auth sessions with Android secure storage. For local development, it reads the Supabase values from the root `.env.local`. To create a distributable APK, configure an Expo/EAS project and add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` as EAS build variables, then run `npm run mobile:apk`. New Android releases are installed by installing the newer APK; unlike the PWA, Android app updates are not automatic.

## Scripts

- `npm run dev` — local web development server
- `npm test` — TypeScript check
- `npm run build` — type-check and create the production PWA bundle
- `npm run bootstrap:admin` — create/promote the initial administrator using the server-only key
- `npm run mobile` — start Expo
- `npm run mobile:apk` — create an Android APK with EAS Build
