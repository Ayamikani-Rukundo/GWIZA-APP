# GWIZA APP Android app

This is the native Android client, with its own mobile navigation, touch-sized controls, secure local authentication storage, check-ins, private journal, community chats, group creation, profile settings, and profile-photo upload. It connects to the same Supabase backend as the web/PWA app. Apply all SQL migrations in order to enable the latest messaging actions and privacy-preserving read status.

For local development, configure the Supabase URL and public anon key in the root `.env.local`, install this app's packages with `npm install --prefix mobile`, and run `npm run mobile:android` (Android Studio/SDK required).

For an installable APK, configure an Expo/EAS project once, add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` to its build environment, and run `npm run mobile:apk`. The EAS preview profile produces an APK. Psychologist sign-up uses the GWIZA server API at `https://gwiza-app.vercel.app`; it requires the latest Supabase migration and a server-only `SUPABASE_SERVICE_ROLE_KEY` on Vercel. Do not put the service-role key in the Android build. Publish the APK in the GWIZA GitHub release, then set the release URL as `VITE_ANDROID_APK_URL` in the web deployment.
