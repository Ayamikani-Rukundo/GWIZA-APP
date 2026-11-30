# GWIZA APP

GWIZA APP is a peer-support space for its community. The web client is a responsive TypeScript app and installable PWA; the Android client is a separate React Native/Expo app. Both use the same Supabase project and role-protected database.

## Run the web app

1. Add your Supabase project URL and **anon/public** key to the root `.env.local` file.
2. Run any migrations not yet applied from `supabase/migrations/` in filename order in the Supabase SQL editor. If migrations through `202611300004_group_management.sql` are already applied, run `202611300005_account_security.sql` before deploying these changes.
3. Set `SUPABASE_SERVICE_ROLE_KEY` and `ADMIN_PASSWORD` in `.env.local`, then run `npm run bootstrap:admin`. This creates or provisions the administrator account using Supabase Auth. The script resets that account's password to `ADMIN_PASSWORD`; change it after the first sign-in.
4. Run `npm run dev` and open the local address Vite prints.

The provided `.env.local` is ignored by Git. `.env.example` lists the required variables without credentials.
`npm run dev` starts the Vite client only; use `vercel dev` to run the `/api/` functions locally, or test them on the deployed Vercel site.

Psychologist sign-up checks and consumes its one-use invitation during account creation, confirms the account without sending a confirmation email, and signs the psychologist in immediately. Other account types continue using Supabase's normal email-confirmation flow. The Vercel functions under `api/` perform psychologist registration and administrator account deletion; set `SUPABASE_SERVICE_ROLE_KEY` as a **server-only Vercel environment variable** for Production and Preview as needed, then redeploy. Do not prefix it with `VITE_` or `EXPO_PUBLIC_`, and never add it to the Android build. Admin deletion permanently removes the Auth account, profile, authored messages, journal/check-in data, memberships, invitations, and profile photos.

## Accounts and privacy

Community sign-up roles are self-selected. Psychologist access requires a one-use invitation issued by the administrator and can optionally be locked to a specific email. Administrator privileges can only be provisioned by the trusted bootstrap script. The SQL migrations enable row-level security for accounts, messages, journals, mood check-ins, groups, and invitations.

Anonymous-circle messages are stored without a sender ID. The journal and personal check-in notes are private to the account owner. Admin school reports include aggregated data only; schools with fewer than five participating members and mood buckets with fewer than five responses are suppressed. A school's total and average are also withheld whenever any mood bucket is suppressed, to prevent deriving a small category by subtraction. Reports never return individual check-ins or notes. GWIZA is a peer-support tool, not diagnosis, therapy, or emergency care.

## Desktop and Android

Deploy the web app to an HTTPS host (for example Vercel). The PWA updates from the deployed site; desktop users can install it from their supported browser's install control. Set `VITE_ANDROID_APK_URL` in the web deployment environment to the direct APK asset URL (for example `https://github.com/Ayamikani-Rukundo/GWIZA-APP/releases/latest/download/gwiza-app.apk`) to enable the landing-page download. Update the variable and redeploy whenever its URL changes.

For Vercel, import this repository and keep the project root set to the repository root. [vercel.json](./vercel.json) configures the Vite build, `dist` output, client-side refresh fallback, and cache behavior. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the optional `VITE_ANDROID_APK_URL` as Vercel environment variables. Also add `SUPABASE_SERVICE_ROLE_KEY` separately as a server-only variable for the `/api/` functions; it must not have a `VITE_` prefix or be exposed to the client. Vercel serves the app but does not provide persistent storage: profiles, messages, journals, check-ins, and uploaded files must be stored in Supabase.

The native Android source is under `mobile/`. It uses its own mobile layouts and stores Supabase auth sessions with Android secure storage. For local development, it reads the Supabase values from the root `.env.local`. To create a distributable APK, configure an Expo/EAS project and add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` as EAS build variables, then run `npm run mobile:apk`. To build and publish a new GitHub release from PowerShell, run `.\scripts\publish-android-release.ps1` from the repository root; it increments the Android version code, pushes that change, builds the APK with EAS, and attaches it to a GitHub Release. New Android releases are installed by installing the newer APK; unlike the PWA, Android app updates are not automatic.

## Scripts

- `npm run dev` — local web development server
- `npm test` — TypeScript check
- `npm run build` — type-check and create the production PWA bundle
- `npm run bootstrap:admin` — create/promote the initial administrator using the server-only key
- `npm run mobile` — start Expo
- `npm run mobile:apk` — create an Android APK with EAS Build
