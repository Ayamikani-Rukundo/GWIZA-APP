# GWIZA Android app

The native Expo app connects to the same Supabase backend as the installable web/PWA. It includes school registration, school-managed student accounts, psychologist appointments, private student reflections, group chats, profile settings, and role-based dashboards.

## Setup

1. Apply the Supabase migrations in filename order, including `202612030001_school_care_workflow.sql`, `202612030002_school_approval_without_email.sql`, and `202612030003_server_provisioning_marker.sql` after `202611300005_account_security.sql`.
2. Set the Supabase project URL and public anon key in the root `.env.local` for local work. For EAS builds, set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` as build variables.
3. Configure `SUPABASE_SERVICE_ROLE_KEY` as a server-only Vercel variable for school requests, student/psychologist provisioning, and deletion APIs. Never put this key in the mobile app or EAS public variables.
4. Install dependencies with `npm install --prefix mobile`. Run `npm run mobile` for Expo development, `npm run mobile:typecheck` to type-check, or `npm run mobile:apk` to build an APK with EAS.

Schools request access without receiving an email code. The GWIZA administrator verifies each request using a known school contact and approves it in the admin portal; accounts cannot access school data before approval. Schools then create student accounts, while the GWIZA administrator creates psychologist accounts and shares credentials privately. The single daily pause combines a five-choice mood check-in with ten short reflection prompts. These prompts are original and non-diagnostic, not a Harvard or clinically validated assessment. Session links are entered manually; Google Calendar/Meet account integration is not included.

The server-provisioning migration uses a protected Supabase app-metadata marker to authorize trusted server-created accounts. Apply it before deploying the matching API routes.

To publish a new APK release, use `.\scripts\publish-android-release.ps1` from the repository root. Android updates require installing the newer APK.
