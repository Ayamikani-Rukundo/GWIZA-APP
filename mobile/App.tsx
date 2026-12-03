import "react-native-url-polyfill/auto";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, Alert as NativeAlert, Animated, BackHandler, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable as NativePressable, ScrollView,
  StyleSheet, Text as NativeText, TextInput as NativeTextInput, View, type ScrollViewInstance,
} from "react-native";
import Constants from "expo-constants";
import * as ImagePicker from "expo-image-picker";
import * as SecureStore from "expo-secure-store";
import { StatusBar as ExpoStatusBar } from "expo-status-bar";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { translateText, type Language } from "./i18n";

type Role = "student" | "school" | "pending_school" | "psychologist" | "admin";
type SchoolOption = { id: string; name: string; nesa_code: string | null; is_registered: boolean; is_pending: boolean };
type Profile = { id: string; display_name: string; role: Role; school: string | null; school_id?: string | null; avatar_url: string | null };
type Chat = { id: string; title: string | null; kind: "direct" | "group" | "anonymous"; created_at: string; created_by?: string | null };
type Message = {
  id: string;
  sender_id: string | null;
  sender_alias: string | null;
  body: string;
  created_at: string;
  edited_at?: string | null;
  is_forwarded?: boolean;
  reply_to_id?: string | null;
};
type Reaction = { message_id: string; emoji: string; reaction_count: number; reacted_by_me: boolean };
type Delivery = { message_id: string; recipient_count: number; read_count: number };
type Screen = "home" | "messages" | "checkin" | "journal" | "appointments" | "school" | "care" | "admin" | "profile";
type Mood = { score: number; face: string; label: string };
const LanguageContext = createContext<{
  language: Language;
  toggleLanguage: () => void;
}>({ language: "en", toggleLanguage: () => undefined });
let activeMobileLanguage: Language = "en";
const Alert = {
  alert(...args: Parameters<typeof NativeAlert.alert>) {
    const [title, message, buttons, options] = args;
    const localizedButtons = buttons?.map((button) => ({
      ...button,
      text: button.text ? translateText(button.text, activeMobileLanguage) : button.text,
    }));
    NativeAlert.alert(
      title ? translateText(title, activeMobileLanguage) : "",
      message ? translateText(message, activeMobileLanguage) : message,
      localizedButtons,
      options,
    );
  },
};

function Text({ children, translate = true, ...props }: React.ComponentProps<typeof NativeText> & { translate?: boolean }) {
  const { language } = useContext(LanguageContext);
  const localized = translate
    ? React.Children.map(children, (child) => typeof child === "string" ? translateText(child, language) : child)
    : children;
  return <NativeText {...props}>{localized}</NativeText>;
}

function TextInput({ placeholder, accessibilityLabel, accessibilityHint, ...props }: React.ComponentProps<typeof NativeTextInput>) {
  const { language } = useContext(LanguageContext);
  return (
    <NativeTextInput
      {...props}
      placeholder={placeholder ? translateText(placeholder, language) : placeholder}
      accessibilityLabel={accessibilityLabel ? translateText(accessibilityLabel, language) : accessibilityLabel}
      accessibilityHint={accessibilityHint ? translateText(accessibilityHint, language) : accessibilityHint}
    />
  );
}

function Pressable({ accessibilityLabel, accessibilityHint, ...props }: React.ComponentProps<typeof NativePressable>) {
  const { language } = useContext(LanguageContext);
  return (
    <NativePressable
      {...props}
      accessibilityLabel={accessibilityLabel ? translateText(accessibilityLabel, language) : accessibilityLabel}
      accessibilityHint={accessibilityHint ? translateText(accessibilityHint, language) : accessibilityHint}
    />
  );
}

function LanguageButton({ styles }: { styles: ReturnType<typeof makeStyles> }) {
  const { language, toggleLanguage } = useContext(LanguageContext);
  return (
    <Pressable
      style={styles.languageButton}
      onPress={toggleLanguage}
      accessibilityRole="button"
      accessibilityLabel={language === "en" ? "Translate" : "Hindura ururimi"}
    >
      <Text style={styles.languageButtonText}>{language === "en" ? "Translate" : "Hindura ururimi"}</Text>
    </Pressable>
  );
}

const config = Constants.expoConfig?.extra as { supabaseUrl?: string; supabaseAnonKey?: string; apiBaseUrl?: string } | undefined;
const authStorage = {
  getItem: (key: string) => SecureStore.getItemAsync(key),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
};
const backend: SupabaseClient | null = config?.supabaseUrl && config.supabaseAnonKey
  ? createClient(config.supabaseUrl, config.supabaseAnonKey, { auth: { storage: authStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } })
  : null;
const moods: Mood[] = [
  { score: 1, face: "😔", label: "Heavy" }, { score: 2, face: "😕", label: "Low" },
  { score: 3, face: "😐", label: "In-between" }, { score: 4, face: "🙂", label: "Pretty good" },
  { score: 5, face: "😊", label: "Good" },
];
const roleLabel = (role: Role) => role === "school" ? "School" : role === "pending_school" ? "School request pending" : role === "psychologist" ? "Verified psychologist" : role === "admin" ? "GWIZA administrator" : "Student";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => new Set());
  const [authLoading, setAuthLoading] = useState(true);
  const [screen, setScreen] = useState<Screen>("home");
  const [chatOpen, setChatOpen] = useState(false);
  const [homeVersion, setHomeVersion] = useState(0);
  const [pendingProfessionalId, setPendingProfessionalId] = useState("");
  const [dark, setDark] = useState(false);
  const [language, setLanguage] = useState<Language>("en");
  const [error, setError] = useState("");
  const screenOpacity = useRef(new Animated.Value(0)).current;
  const screenOffset = useRef(new Animated.Value(7)).current;

  useEffect(() => {
    screenOpacity.setValue(0);
    screenOffset.setValue(7);
    const transition = Animated.parallel([
      Animated.timing(screenOpacity, { toValue: 1, duration: 190, useNativeDriver: true }),
      Animated.timing(screenOffset, { toValue: 0, duration: 190, useNativeDriver: true }),
    ]);
    transition.start();
    return () => transition.stop();
  }, [screen, screenOffset, screenOpacity]);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync("gwiza-theme").then((value) => {
      if (active) setDark(value === "dark");
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not load your display settings.");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    activeMobileLanguage = language;
  }, [language]);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync("gwiza-language").then((value) => {
      if (active && value === "rw") setLanguage("rw");
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not load your language setting.");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!backend) { setAuthLoading(false); return; }
    void backend.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) setError(sessionError.message);
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: { subscription } } = backend.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession));
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!backend || !session) { setProfile(null); return; }
    let active = true;
    void backend.from("profiles").select("id,display_name,role,school,school_id,avatar_url").eq("id", session.user.id).single()
      .then(({ data, error: profileError }) => {
        if (!active) return;
        if (profileError) setError(profileError.message);
        else setProfile(data as Profile);
      });
    const channel = backend.channel(`mobile-profile-live-${session.user.id}`)
      .on("postgres_changes", {
        event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${session.user.id}`,
      }, (payload) => {
        if (active) setProfile(payload.new as Profile);
      })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setError("Live profile updates are temporarily unavailable.");
        }
      });
    return () => {
      active = false;
      void backend.removeChannel(channel);
    };
  }, [session]);

  useEffect(() => {
    if (profile?.role === "school") setScreen("school");
    else if (profile?.role === "psychologist") setScreen("care");
    else if (profile?.role === "admin") setScreen("admin");
    else if (profile) setScreen("home");
  }, [profile?.id, profile?.role]);

  useEffect(() => {
    if (!backend || !profile) { setOnlineIds(new Set()); return; }
    let active = true;
    const channel = backend.channel("gwiza-community-presence", { config: { presence: { key: profile.id } } });
    channel.on("presence", { event: "sync" }, () => {
      if (active) setOnlineIds(new Set(Object.keys(channel.presenceState())));
    }).subscribe((status) => {
      if (status === "SUBSCRIBED") {
        void channel.track({ display_name: profile.display_name }).then((result) => {
          if (active && result !== "ok") setError("Community presence is unavailable right now.");
        }).catch((reason: unknown) => {
          if (active) setError(reason instanceof Error ? reason.message : "Community presence is unavailable right now.");
        });
      } else if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
        setError("Community presence is unavailable right now.");
      }
    });
    return () => {
      active = false;
      void backend.removeChannel(channel);
    };
  }, [profile?.display_name, profile?.id]);

  const colors = dark ? night : day;
  const styles = useMemo(() => makeStyles(colors), [dark]);
  function toggleTheme() {
    setDark((value) => {
      const next = !value;
      void SecureStore.setItemAsync("gwiza-theme", next ? "dark" : "light").catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "Could not save your display settings.");
      });
      return next;
    });
  }

  const toggleLanguage = useCallback(() => {
    setLanguage((value) => {
      const next: Language = value === "en" ? "rw" : "en";
      void SecureStore.setItemAsync("gwiza-language", next).catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "Could not save your language setting.");
      });
      return next;
    });
  }, []);

  return (
    <LanguageContext.Provider value={{ language, toggleLanguage }}>
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <ExpoStatusBar style={dark ? "light" : "dark"} />
        {authLoading || (session && !profile) ? (
          <View style={styles.center}><ActivityIndicator color={colors.green} /><Text style={styles.smallMuted}>Getting your space ready…</Text></View>
        ) : !session || !profile ? (
          <AuthScreen styles={styles} error={error} onError={setError} onSignedIn={setSession} />
        ) : profile.role === "pending_school" ? (
          <View style={styles.screen}>
            <View style={[styles.card, styles.pageContent]}>
              <LanguageButton styles={styles} />
              <Text style={styles.eyebrow}>SCHOOL ACCESS REVIEW</Text>
              <Text style={styles.pageTitle}>Request received</Text>
              <Text style={styles.smallMuted}>The GWIZA administrator will verify the request with the school before enabling access. No confirmation email or code is needed.</Text>
              <Text style={styles.label}>SCHOOL</Text><Text style={styles.chatName} translate={false}>{profile.school ?? "Participating school"}</Text>
              <Text style={styles.label}>REQUEST EMAIL</Text><Text style={styles.chatName}>{session.user.email}</Text>
              <Text style={styles.smallMuted}>After approval, sign in with the email and password you chose. The GWIZA administrator should verify your request using a known school contact.</Text>
              <Pressable style={styles.primary} onPress={() => void backend!.auth.signOut()}><Text style={styles.primaryText}>Sign out</Text></Pressable>
            </View>
          </View>
        ) : (
          <>
            {!chatOpen && <View style={styles.topBar}>
              <View style={styles.brandIcon}><Image source={require("./assets/gwiza-logo.png")} style={styles.brandIconImage} resizeMode="contain" /></View>
              <Pressable style={styles.topTitle} onPress={() => { setChatOpen(false); setScreen("home"); }} accessibilityRole="button" accessibilityLabel="Return to home">
                <Text style={styles.brand}>GWIZA APP</Text><Text style={styles.topSubtitle}>A space to share</Text>
              </Pressable>
              <LanguageButton styles={styles} />
              <Pressable style={styles.themeButton} onPress={toggleTheme}><Text style={styles.themeGlyph}>{dark ? "☀" : "☾"}</Text></Pressable>
            </View>}
            {error ? <Pressable style={styles.errorBanner} onPress={() => setError("")}><Text style={styles.errorText}>{error}  ×</Text></Pressable> : null}
            <View style={styles.screen}>
              <View pointerEvents="none" style={styles.backgroundArt}>
                <View style={styles.backgroundOrbBlue} />
                <View style={styles.backgroundOrbGreen} />
                <View style={styles.backgroundOrbBottom} />
                <View style={styles.backgroundMeshOne} />
                <View style={styles.backgroundMeshTwo} />
                <View style={styles.backgroundLineOne} />
                <View style={styles.backgroundLineTwo} />
              </View>
              <Animated.View style={{ flex: 1, zIndex: 1, opacity: screenOpacity, transform: [{ translateY: screenOffset }] }}>
                {screen === "home" && <MobileHomeDashboard backend={backend!} profile={profile} styles={styles} onlineIds={onlineIds} onNavigate={setScreen} onOpenProfessional={(person) => { setPendingProfessionalId(person.id); setScreen("messages"); }} />}
                {screen === "messages" && <MobileMessages backend={backend!} profile={profile} styles={styles} colors={colors} homeVersion={homeVersion} onlineIds={onlineIds} pendingProfessionalId={pendingProfessionalId} onContactHandled={setPendingProfessionalId} onChatOpenChange={setChatOpen} onError={setError} />}
                {screen === "checkin" && <MobileCheckin backend={backend!} profile={profile} styles={styles} colors={colors} />}
                {screen === "journal" && <MobileJournal backend={backend!} profile={profile} styles={styles} colors={colors} onError={setError} />}
                {screen === "appointments" && profile.role === "student" && <MobileAppointments backend={backend!} profile={profile} styles={styles} onError={setError} />}
                {screen === "school" && profile.role === "school" && <MobileSchoolDashboard backend={backend!} profile={profile} styles={styles} onError={setError} />}
                {screen === "care" && profile.role === "psychologist" && <MobilePsychologistDashboard backend={backend!} profile={profile} styles={styles} onError={setError} onOpenChat={(id) => { setPendingProfessionalId(id); setScreen("messages"); }} />}
                {screen === "admin" && profile.role === "admin" && <MobileAdminDashboard backend={backend!} styles={styles} onError={setError} />}
                {screen === "profile" && <MobileProfile backend={backend!} profile={profile} session={session} styles={styles} colors={colors} onSignOut={() => void backend!.auth.signOut()} onError={setError} />}
              </Animated.View>
            </View>
            {!chatOpen && <View style={styles.bottomBar}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.bottomTabs}>
              {(profile.role === "school"
                ? ([["school", "▦", "School"], ["messages", "◌", "Chat"], ["profile", "◉", "You"]] as const)
                : profile.role === "psychologist"
                  ? ([["care", "▦", "Care"], ["messages", "◌", "Chats"], ["profile", "◉", "You"]] as const)
                  : profile.role === "admin"
                    ? ([["admin", "▦", "Admin"], ["messages", "◌", "Chats"], ["profile", "◉", "You"]] as const)
                    : ([["home", "⌂", "Home"], ["messages", "◌", "Chats"], ["appointments", "▦", "Sessions"], ["checkin", "♡", "Daily pause"], ["journal", "▤", "Journal"], ["profile", "◉", "You"]] as const)
              ).map(([key, glyph, label]) => (
                <Pressable key={key} style={styles.tab} onPress={() => { setChatOpen(false); setScreen(key); }}>
                  <View style={[styles.tabIcon, key === "messages" ? styles.tabIconChat : key === "checkin" ? styles.tabIconCheckin : key === "appointments" ? styles.tabIconAppointments : key === "journal" ? styles.tabIconJournal : key === "profile" ? styles.tabIconProfile : styles.tabIconHome]}>
                    <Text style={[styles.tabGlyph, screen === key && styles.tabActive]}>{glyph}</Text>
                  </View>
                  <Text style={[styles.tabLabel, screen === key && styles.tabActive]}>{label}</Text>
                </Pressable>
              ))}
              </ScrollView>
            </View>}
          </>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
    </LanguageContext.Provider>
  );
}

function AuthScreen({ styles, error, onError, onSignedIn }: {
  styles: ReturnType<typeof makeStyles>; error: string;
  onError: (message: string) => void; onSignedIn: (session: Session | null) => void;
}) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [schoolId, setSchoolId] = useState("");
  const [schoolSearch, setSchoolSearch] = useState("");
  const [schoolListOpen, setSchoolListOpen] = useState(false);
  const [schools, setSchools] = useState<SchoolOption[]>([]);
  const [audience, setAudience] = useState<"student" | "school" | "professional">("student");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const selectedSchool = schools.find((school) => school.id === schoolId);
  const visibleSchools = schools.filter((school) => school.name.toLowerCase().includes(schoolSearch.trim().toLowerCase()));

  useEffect(() => {
    if (!backend || mode !== "signup") return;
    let active = true;
    void backend.rpc("list_public_gwiza_schools").then(({ data, error: schoolError }) => {
      if (!active) return;
      if (schoolError?.code === "PGRST202") onError("The participating school list is unavailable. The school workflow migration may not be applied yet; ask the administrator to apply the latest migration, then reload.");
      else if (schoolError) onError(`Participating schools could not be loaded: ${schoolError.message}`);
      else setSchools((data ?? []) as SchoolOption[]);
    });
    return () => { active = false; };
  }, [mode, onError]);

  async function submit() {
    if (!backend) { onError("Add Supabase project URL and public anon key to the root .env.local before building."); return; }
    onError("");
    setBusy(true);
    try {
      if (mode === "signin") {
        const { data, error: signInError } = await backend.auth.signInWithPassword({ email: email.trim(), password });
        if (signInError) throw signInError;
        onSignedIn(data.session);
      } else {
        if (schoolId === "other") throw new Error("GWIZA is currently onboarding the participating schools listed here. Contact the GWIZA team to request another school.");
        if (!selectedSchool) throw new Error("Choose a participating school from the list.");
        if (selectedSchool.is_registered) throw new Error("This school already has a GWIZA account. Sign in with that email or contact the GWIZA administrator.");
        if (selectedSchool.is_pending) throw new Error("This school already has a request awaiting the GWIZA administrator's review.");
        const result = await mobilePublicApiPost("/api/school/request-registration", {
          displayName: name.trim(), email: email.trim(), password, schoolId,
        });
        setPassword("");
        setMode("signin");
        Alert.alert("Request submitted", `${result?.schoolName ?? selectedSchool.name} is awaiting the GWIZA administrator's review. No verification email or code is required. Sign in with these credentials after approval.`);
      }
    } catch (reason) { onError(reason instanceof Error ? reason.message : "Unable to sign in. Please try again."); }
    finally { setBusy(false); }
  }
  return (
    <KeyboardAvoidingView style={styles.authWrap} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View pointerEvents="none" style={styles.authBackgroundArt}>
        <View style={styles.backgroundOrbBlue} />
        <View style={styles.backgroundOrbGreen} />
        <View style={styles.backgroundOrbBottom} />
        <View style={styles.backgroundMeshOne} />
        <View style={styles.backgroundMeshTwo} />
        <View style={styles.backgroundLineOne} />
        <View style={styles.backgroundLineTwo} />
      </View>
      <ScrollView contentContainerStyle={styles.authScroll} keyboardShouldPersistTaps="handled">
        <View style={{ width: "100%", alignItems: "flex-end", marginBottom: 8 }}><LanguageButton styles={styles} /></View>
        <View style={styles.authLogo}><Image source={require("./assets/gwiza-logo.png")} style={styles.authLogoImage} resizeMode="contain" /></View>
        <Text style={styles.authEyebrow}>GWIZA APP · SCHOOL WELLBEING</Text>
        <Text style={styles.authTitle}>A calmer space{"\n"}<Text style={styles.greenText}>to connect.</Text></Text>
        <Text style={styles.authIntro}>Private student support, coordinated with participating schools and verified psychologists.</Text>
        <View style={styles.authCard}>
          <Text style={styles.sectionTitle}>{mode === "signup" ? "Request school access" : "Welcome back"}</Text>
          <View style={styles.authTabs}>
            <Pressable style={[styles.authTab, mode === "signin" && styles.authTabActive]} onPress={() => { setMode("signin"); onError(""); }}><Text style={styles.authTabText}>Sign in</Text></Pressable>
            <Pressable style={[styles.authTab, mode === "signup" && styles.authTabActive]} onPress={() => { setMode("signup"); onError(""); }}><Text style={styles.authTabText}>Register school</Text></Pressable>
          </View>
          {mode === "signin" && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.roleRow}>
            {([["student", "Student"], ["school", "School"], ["professional", "Psychologist / Admin"]] as const).map(([key, label]) => <Pressable key={key} style={[styles.roleChip, key === "student" ? styles.roleToneStudent : key === "school" ? styles.roleToneSchool : styles.roleToneProfessional, audience === key && styles.roleSelected]} onPress={() => setAudience(key)}><Text style={[styles.roleText, audience === key && styles.roleTextActive]}>{label}</Text></Pressable>)}
          </ScrollView>}
          {mode === "signup" && <>
            <Field label="School account manager's name" value={name} onChangeText={setName} placeholder="Your full name" styles={styles} />
            <View style={styles.field}>
              <Text style={styles.label}>Participating school</Text>
              <View style={styles.schoolComboControl}>
                <TextInput
                  style={styles.schoolComboInput}
                  value={schoolSearch}
                  onFocus={() => setSchoolListOpen(true)}
                  onChangeText={(value) => { setSchoolSearch(value); setSchoolId(""); setSchoolListOpen(true); }}
                  placeholder="Type or choose a school"
                  placeholderTextColor={colorsMuted}
                  autoCapitalize="words"
                  autoCorrect={false}
                  accessibilityLabel="Participating school"
                  accessibilityHint="Type a school name or open the list to choose one"
                />
                <Pressable style={styles.schoolComboToggle} onPress={() => setSchoolListOpen((open) => !open)} accessibilityRole="button" accessibilityLabel="Toggle school list">
                  <Text style={styles.schoolComboChevron}>{schoolListOpen ? "⌃" : "⌄"}</Text>
                </Pressable>
              </View>
              {schoolListOpen && <ScrollView style={styles.schoolPicker} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {visibleSchools.map((school) => <Pressable key={school.id} style={[styles.schoolChoice, schoolId === school.id && styles.roleSelected]} onPress={() => { setSchoolId(school.id); setSchoolSearch(school.name); setSchoolListOpen(false); }}>
                  <Text style={[styles.roleText, schoolId === school.id && styles.roleTextActive]}>{school.name}{school.nesa_code ? ` · ${school.nesa_code}` : ""}</Text>
                  {(school.is_registered || school.is_pending) && <Text style={styles.schoolChoiceMeta}>{school.is_registered ? "Already registered" : "Awaiting approval"}</Text>}
                </Pressable>)}
                {!visibleSchools.length && <Text style={styles.schoolPickerEmpty}>No participating schools match that search.</Text>}
                <Pressable style={[styles.schoolChoice, schoolId === "other" && styles.roleSelected]} onPress={() => { setSchoolId("other"); setSchoolSearch("Other / not listed"); setSchoolListOpen(false); }}>
                  <Text style={styles.roleText}>Other / not listed</Text><Text style={styles.schoolChoiceMeta}>Ask GWIZA to add your school</Text>
                </Pressable>
              </ScrollView>}
            </View>
            {schoolId === "other" && <Text style={styles.errorText}>GWIZA is currently onboarding the listed schools. Contact the GWIZA team to request another school.</Text>}
            {selectedSchool?.is_registered && <Text style={styles.errorText}>This school already has an account. Sign in or contact the GWIZA administrator.</Text>}
            {selectedSchool?.is_pending && <Text style={styles.errorText}>This school already has a request awaiting the GWIZA administrator's review.</Text>}
          </>}
          <Field label="Email address" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" styles={styles} />
          <View style={styles.passwordLabel}><Text style={styles.label}>Password</Text><Pressable onPress={() => setShowPassword(!showPassword)}><Text style={styles.showPassword}>{showPassword ? "Hide" : "Show"}</Text></Pressable></View>
          <Field label="" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secureTextEntry={!showPassword} styles={styles} />
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <Pressable style={[styles.primary, busy && styles.disabled]} onPress={() => void submit()} disabled={busy || (mode === "signup" && (selectedSchool?.is_registered || selectedSchool?.is_pending))}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{mode === "signin" ? "Sign in to your space" : "Request school access"}   →</Text>}
          </Pressable>
          {mode === "signin" && <Text style={styles.smallMuted}>{audience === "student" ? "Student accounts are created by participating schools." : audience === "school" ? "The GWIZA administrator reviews school access requests. No email code is used." : "The GWIZA administrator creates psychologist and administrator accounts."}</Text>}
        </View>
        <Text style={styles.safetyText}>GWIZA supports wellbeing but does not diagnose or replace professional or emergency care.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ label, styles, ...props }: { label: string; styles: ReturnType<typeof makeStyles> } & React.ComponentProps<typeof TextInput>) {
  return <View style={styles.field}>{label ? <Text style={styles.label}>{label}</Text> : null}<TextInput {...props} style={styles.input} placeholderTextColor={colorsMuted} autoCapitalize={props.autoCapitalize ?? "sentences"} /></View>;
}

function MobileConfirmDialog({ visible, title, message, confirmLabel, styles, onCancel, onConfirm }: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  styles: ReturnType<typeof makeStyles>;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard} accessibilityRole="alert">
          <Text style={styles.sectionTitle}>{title}</Text>
          <Text style={styles.smallMuted}>{message}</Text>
          <View style={styles.modalActions}>
            <Pressable style={styles.softButton} onPress={onCancel}><Text style={styles.softButtonText}>Cancel</Text></Pressable>
            <Pressable style={styles.dangerButton} onPress={onConfirm}><Text style={styles.dangerButtonText}>{confirmLabel}</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function mobileDateKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function mobileCheckinStreak(entries: { created_at: string }[]) {
  const days = new Set(entries.map((entry) => mobileDateKey(new Date(entry.created_at))));
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  if (!days.has(mobileDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (streak < 60 && days.has(mobileDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

type MobileSlot = { id: string; psychologist_id: string; starts_at: string; ends_at: string; is_open: boolean };
type MobileAppointment = {
  id: string; slot_id: string; student_id: string; psychologist_id: string;
  status: "requested" | "confirmed" | "declined" | "cancelled" | "completed";
  student_message: string | null; meeting_url: string | null; conversation_id: string | null; created_at: string;
};
type MobilePayment = { id: string; period_start: string; amount: number; currency: string; status: string };

function mobileDateLabel(value: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

async function mobileApiPost(client: SupabaseClient, path: string, body: Record<string, unknown>) {
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (!data.session?.access_token) throw new Error("Sign in again before continuing.");
  const baseUrl = config?.apiBaseUrl?.replace(/\/+$/, "");
  if (!baseUrl) throw new Error("The secure GWIZA server API is not configured in this app version.");
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(result?.error ?? "The request could not be completed.");
  return result;
}

async function mobilePublicApiPost(path: string, body: Record<string, unknown>) {
  const baseUrl = config?.apiBaseUrl?.replace(/\/+$/, "");
  if (!baseUrl) throw new Error("The secure GWIZA server API is not configured in this app version.");
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null) as { error?: string; schoolName?: string } | null;
  if (!response.ok) throw new Error(result?.error ?? "The request could not be completed.");
  return result;
}

function MobileSchoolDashboard({ backend: client, profile, styles, onError }: {
  backend: SupabaseClient; profile: Profile; styles: ReturnType<typeof makeStyles>; onError: (message: string) => void;
}) {
  const [students, setStudents] = useState<Profile[]>([]);
  const [metrics, setMetrics] = useState<Record<string, number>>({});
  const [moods, setMoods] = useState<{ score: number; response_count: number | null }[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedDelete, setSelectedDelete] = useState<Profile | null>(null);

  const load = useCallback(async () => {
    if (!profile.school_id) return;
    const [studentResult, metricsResult, moodResult] = await Promise.all([
      client.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").eq("school_id", profile.school_id).eq("role", "student").order("display_name"),
      client.rpc("school_dashboard_metrics", { days_back: 30 }),
      client.rpc("school_mood_distribution", { days_back: 30 }),
    ]);
    if (studentResult.error) onError(`Student roster could not be loaded: ${studentResult.error.message}`);
    else setStudents((studentResult.data ?? []) as Profile[]);
    if (metricsResult.error) onError(`School analytics could not be loaded: ${metricsResult.error.message}`);
    else setMetrics(Object.fromEntries((metricsResult.data ?? []).map((item: { metric: string; value: number }) => [item.metric, Number(item.value)])));
    if (moodResult.error) onError(`Anonymous mood summary could not be loaded: ${moodResult.error.message}`);
    else setMoods((moodResult.data ?? []) as typeof moods);
  }, [client, onError, profile.school_id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let active = true;
    const channel = client.channel(`mobile-school-dashboard-${profile.school_id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: `school_id=eq.${profile.school_id}` }, () => { if (active) void load(); })
      .subscribe();
    const fallback = setInterval(() => { if (active) void load(); }, 30000);
    return () => { active = false; clearInterval(fallback); void client.removeChannel(channel); };
  }, [client, load, profile.school_id]);

  async function createStudent() {
    setBusy(true);
    try {
      await mobileApiPost(client, "/api/school/create-student", { displayName: name.trim(), email: email.trim(), password });
      setName(""); setEmail(""); setPassword("");
      Alert.alert("Student account created", "Give the login email and temporary password to the student privately.");
      await load();
    } catch (reason) { onError(reason instanceof Error ? reason.message : "The student account could not be created."); }
    finally { setBusy(false); }
  }
  async function deleteStudent() {
    if (!selectedDelete) return;
    setBusy(true);
    try {
      await mobileApiPost(client, "/api/school/delete-student", { userId: selectedDelete.id });
      setSelectedDelete(null);
      await load();
    } catch (reason) { onError(reason instanceof Error ? reason.message : "The student account could not be deleted."); }
    finally { setBusy(false); }
  }

  const moodNames = ["Heavy", "Low", "In-between", "Good", "Great"];
  const moodColors = ["#e36e83", "#ed9e63", "#a478dd", "#39a8ce", "#38ae7e"];
  const highestCount = Math.max(...moods.map((item) => item.response_count ?? 0), 1);
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>PARTICIPATING SCHOOL</Text><Text style={styles.pageTitle}>{profile.school ?? "School overview"}</Text>
    <Text style={styles.bodyText}>Manage student access and follow privacy-protected wellbeing trends.</Text>
    <View style={styles.homeStats}>
      <View style={styles.homeStatCard}><Text style={styles.homeStatLabel}>STUDENTS</Text><Text style={styles.homeStatValue}>{students.length}</Text></View>
      <View style={styles.homeStatCard}><Text style={styles.homeStatLabel}>CHECK-INS</Text><Text style={styles.homeStatValue}>{metrics.checkins ?? 0}</Text><Text style={styles.homeStatCaption}>Past 30 days</Text></View>
      <View style={styles.homeStatCard}><Text style={styles.homeStatLabel}>CARE REQUESTS</Text><Text style={styles.homeStatValue}>{metrics.appointments ?? 0}</Text></View>
      <View style={styles.homeStatCard}><Text style={styles.homeStatLabel}>REFLECTIONS</Text><Text style={styles.homeStatValue}>{metrics.reflections ?? 0}</Text><Text style={styles.homeStatCaption}>Past 30 days</Text></View>
    </View>
    <View style={styles.card}>
      <Text style={styles.sectionLabel}>ANONYMOUS · LAST 30 DAYS</Text><Text style={styles.sectionTitle}>Mood check-ins</Text>
      <Text style={styles.smallMuted}>Category totals under five are hidden to protect student privacy. This is not a diagnosis.</Text>
      {moods.map((item, index) => <View key={item.score} style={styles.mobileBarRow}>
        <Text style={styles.mobileBarLabel}>{moodNames[index]}</Text><View style={styles.mobileBarTrack}><View style={[styles.mobileBarFill, { width: `${(item.response_count ?? 0) / highestCount * 100}%`, backgroundColor: moodColors[index] }]} /></View><Text style={styles.mobileBarValue}>{item.response_count ?? "—"}</Text>
      </View>)}
      <Text style={styles.smallMuted}>No individual check-ins, notes, or student answers are shown.</Text>
    </View>
    <View style={styles.card}>
      <Text style={styles.sectionLabel}>ACCOUNT MANAGEMENT</Text><Text style={styles.sectionTitle}>Add a student</Text>
      <Field label="Student full name" value={name} onChangeText={setName} styles={styles} />
      <Field label="Student email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" styles={styles} />
      <Field label="Temporary password · 8 characters minimum" value={password} onChangeText={setPassword} secureTextEntry styles={styles} />
      <Pressable style={[styles.primary, busy && styles.disabled]} disabled={busy || !name.trim() || !email.trim() || password.length < 8} onPress={() => void createStudent()}><Text style={styles.primaryText}>{busy ? "Creating…" : "Create student account"}</Text></Pressable>
    </View>
    <View style={styles.card}><Text style={styles.sectionTitle}>Student accounts · {students.length}</Text>
      {students.map((student) => <View style={styles.memberRow} key={student.id}><View style={styles.memberCopy}><Text style={styles.chatName} translate={false}>{student.display_name}</Text><Text style={styles.smallMuted} translate={false}>{student.school}</Text></View><Pressable style={styles.deleteStudentButton} onPress={() => setSelectedDelete(student)}><Text style={styles.dangerButtonText}>Delete</Text></Pressable></View>)}
      {!students.length && <Text style={styles.emptyHint}>No students are registered yet.</Text>}
    </View>
    <MobileSchoolCircleManager backend={client} profile={profile} students={students} styles={styles} onError={onError} />
    <MobileConfirmDialog visible={Boolean(selectedDelete)} title="Permanently delete student?" message={`${selectedDelete?.display_name ?? "This student"}'s account and associated chats, journal entries and check-ins will be deleted.`} confirmLabel={busy ? "Deleting…" : "Delete permanently"} styles={styles} onCancel={() => setSelectedDelete(null)} onConfirm={() => void deleteStudent()} />
  </ScrollView>;
}

function MobileSchoolCircleManager({ backend: client, profile, students, styles, onError }: {
  backend: SupabaseClient; profile: Profile; students: Profile[]; styles: ReturnType<typeof makeStyles>;
  onError: (message: string) => void;
}) {
  const [circle, setCircle] = useState<Chat | null>(null);
  const [members, setMembers] = useState<{ user_id: string; display_name: string | null }[]>([]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!profile.school_id) return;
    const { data: circleData, error: circleError } = await client.from("conversations")
      .select("id,title,kind,created_at,created_by")
      .eq("school_id", profile.school_id).eq("kind", "anonymous").maybeSingle();
    if (circleError) { onError(`School chat could not be loaded: ${circleError.message}`); return; }
    if (!circleData) { setCircle(null); setMembers([]); return; }
    const activeCircle = circleData as Chat;
    setCircle(activeCircle);
    setTitle(activeCircle.title ?? "Anonymous student space");
    const { data: memberData, error: memberError } = await client.from("conversation_members")
      .select("user_id,display_name").eq("conversation_id", activeCircle.id).order("joined_at");
    if (memberError) onError(`School chat members could not be loaded: ${memberError.message}`);
    else setMembers((memberData ?? []) as typeof members);
  }, [client, onError, profile.school_id]);
  useEffect(() => { void load(); }, [load]);

  async function saveTitle() {
    if (!circle || !title.trim()) { onError("Enter a name for the anonymous school chat."); return; }
    setBusy(true);
    const { error } = await client.from("conversations").update({ title: title.trim() }).eq("id", circle.id);
    if (error) onError(`School chat name could not be updated: ${error.message}`);
    else { Alert.alert("Chat name updated"); await load(); }
    setBusy(false);
  }
  async function addStudent(student: Profile) {
    if (!circle) return;
    setBusy(true);
    const alias = `Student ${Math.floor(1000 + Math.random() * 9000)}`;
    const { error } = await client.from("conversation_members").insert({
      conversation_id: circle.id, user_id: student.id, display_name: alias,
    });
    if (error) onError(`Student could not be added to the anonymous chat: ${error.message}`);
    else await load();
    setBusy(false);
  }
  async function removeStudent(member: { user_id: string; display_name: string | null }) {
    if (!circle) return;
    const { error } = await client.from("conversation_members").delete()
      .eq("conversation_id", circle.id).eq("user_id", member.user_id);
    if (error) onError(`Student could not be removed from the anonymous chat: ${error.message}`);
    else await load();
  }
  async function clearMessages() {
    if (!circle) return;
    setBusy(true);
    const { error } = await client.from("messages").delete().eq("conversation_id", circle.id);
    if (error) onError(`School chat messages could not be cleared: ${error.message}`);
    else Alert.alert("Messages cleared", "The anonymous circle remains open for students.");
    setBusy(false);
  }

  const studentMembers = members.filter((member) => students.some((student) => student.id === member.user_id));
  const notJoined = students.filter((student) => !members.some((member) => member.user_id === student.id));
  return <View style={styles.card}>
    <Text style={styles.sectionLabel}>ANONYMOUS STUDENT SPACE</Text><Text style={styles.sectionTitle}>Manage your school chat</Text>
    {!circle ? <Text style={styles.emptyHint}>The school chat is not available yet. Contact GWIZA support.</Text> : <>
      <Text style={styles.smallMuted}>Students use an anonymous alias in this circle. Private reflections and check-ins are not shown here.</Text>
      <Field label="Circle name" value={title} onChangeText={setTitle} styles={styles} />
      <Pressable style={styles.softButton} onPress={() => void saveTitle()} disabled={busy}><Text style={styles.softButtonText}>Save chat name</Text></Pressable>
      <Text style={styles.sectionLabel}>MEMBERS · {studentMembers.length}</Text>
      {studentMembers.map((member) => <View style={styles.memberRow} key={member.user_id}><View style={styles.memberCopy}><Text style={styles.chatName} translate={false}>{member.display_name ?? "Anonymous student"}</Text><Text style={styles.smallMuted}>Student alias</Text></View><Pressable style={styles.deleteStudentButton} onPress={() => Alert.alert("Remove from school chat?", "The student can be added back later.", [{ text: "Cancel" }, { text: "Remove", style: "destructive", onPress: () => void removeStudent(member) }])}><Text style={styles.dangerButtonText}>Remove</Text></Pressable></View>)}
      {notJoined.length > 0 && <><Text style={styles.sectionLabel}>ADD SCHOOL STUDENTS</Text>{notJoined.map((student) => <View style={styles.memberRow} key={student.id}><View style={styles.memberCopy}><Text style={styles.chatName} translate={false}>{student.display_name}</Text></View><Pressable style={styles.primaryCompact} onPress={() => void addStudent(student)} disabled={busy}><Text style={styles.primaryText}>Add</Text></Pressable></View>)}</>}
      <Pressable style={styles.dangerButton} onPress={() => Alert.alert("Clear all school chat messages?", "This permanently removes messages for everyone but keeps the anonymous school circle active.", [{ text: "Cancel" }, { text: "Clear messages", style: "destructive", onPress: () => void clearMessages() }])} disabled={busy}><Text style={styles.dangerButtonText}>Clear messages</Text></Pressable>
    </>}
  </View>;
}

function MobilePsychologistDashboard({ backend: client, profile, styles, onError, onOpenChat }: {
  backend: SupabaseClient; profile: Profile; styles: ReturnType<typeof makeStyles>; onError: (message: string) => void;
  onOpenChat: (studentId: string) => void;
}) {
  const [appointments, setAppointments] = useState<MobileAppointment[]>([]);
  const [students, setStudents] = useState<Map<string, Profile>>(new Map());
  const [slots, setSlots] = useState<MobileSlot[]>([]);
  const [payments, setPayments] = useState<MobilePayment[]>([]);
  const [startTime, setStartTime] = useState("");
  const [meetingLinks, setMeetingLinks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [appointmentResult, slotResult, paymentResult] = await Promise.all([
      client.from("care_appointments").select("id,slot_id,student_id,psychologist_id,status,student_message,meeting_url,conversation_id,created_at").eq("psychologist_id", profile.id).order("created_at", { ascending: false }).limit(100),
      client.from("psychologist_availability").select("id,psychologist_id,starts_at,ends_at,is_open").eq("psychologist_id", profile.id).order("starts_at").limit(100),
      client.from("psychologist_payments").select("id,period_start,amount,currency,status").eq("psychologist_id", profile.id).order("period_start", { ascending: false }).limit(12),
    ]);
    if (appointmentResult.error) onError(`Session requests could not be loaded: ${appointmentResult.error.message}`);
    else {
      const rows = (appointmentResult.data ?? []) as MobileAppointment[];
      setAppointments(rows);
      const ids = [...new Set(rows.map((item) => item.student_id))];
      if (ids.length) {
        const { data, error } = await client.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").in("id", ids);
        if (error) onError(`Student details could not be loaded: ${error.message}`);
        else setStudents(new Map(((data ?? []) as Profile[]).map((student) => [student.id, student])));
      } else setStudents(new Map());
    }
    if (slotResult.error) onError(`Availability could not be loaded: ${slotResult.error.message}`);
    else setSlots((slotResult.data ?? []) as MobileSlot[]);
    if (paymentResult.error) onError(`Payment history could not be loaded: ${paymentResult.error.message}`);
    else setPayments((paymentResult.data ?? []) as MobilePayment[]);
  }, [client, onError, profile.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let active = true;
    const channel = client.channel(`mobile-psychologist-care-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "care_appointments", filter: `psychologist_id=eq.${profile.id}` }, () => { if (active) void load(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "psychologist_availability", filter: `psychologist_id=eq.${profile.id}` }, () => { if (active) void load(); })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) onError("Live appointment updates are temporarily unavailable; the workspace will keep checking.");
      });
    const fallback = setInterval(() => { if (active) void load(); }, 30000);
    return () => { active = false; clearInterval(fallback); void client.removeChannel(channel); };
  }, [client, load, onError, profile.id]);
  const requests = appointments.filter((item) => item.status === "requested");
  const completed = appointments.filter((item) => item.status === "completed").length;
  const confirmed = appointments.filter((item) => item.status === "confirmed").length;
  const maximumActivity = Math.max(requests.length, confirmed, completed, 1);
  const futureSlots = slots.filter((slot) => new Date(slot.starts_at) > new Date());

  async function addSlot() {
    const start = new Date(startTime);
    if (!Number.isFinite(start.getTime()) || start <= new Date()) { onError("Enter a future date and time, for example 2026-12-15T14:00."); return; }
    setBusy(true);
    const { error } = await client.from("psychologist_availability").insert({
      psychologist_id: profile.id, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 30 * 60_000).toISOString(), is_open: true,
    });
    if (error) onError(`Availability could not be saved: ${error.message}`);
    else { setStartTime(""); await load(); }
    setBusy(false);
  }
  async function updateAppointment(item: MobileAppointment, status: MobileAppointment["status"]) {
    setBusy(true);
    const meetingUrl = meetingLinks[item.id]?.trim() || item.meeting_url;
    if (meetingUrl && !meetingUrl.startsWith("https://")) { onError("Enter a complete HTTPS Google Meet or video-call link."); setBusy(false); return; }
    const { error } = await client.from("care_appointments").update({ status, meeting_url: meetingUrl }).eq("id", item.id);
    if (error) onError(`Session request could not be updated: ${error.message}`);
    else await load();
    setBusy(false);
  }
  async function closeSlot(slot: MobileSlot) {
    setBusy(true);
    const { error } = await client.from("psychologist_availability").update({ is_open: false }).eq("id", slot.id);
    if (error) onError(`Availability could not be removed: ${error.message}`);
    else await load();
    setBusy(false);
  }

  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>VERIFIED PSYCHOLOGIST</Text><Text style={styles.pageTitle}>Care workspace</Text>
    <View style={styles.homeStats}>
      <View style={styles.homeStatCard}><Text style={styles.homeStatLabel}>NEW REQUESTS</Text><Text style={styles.homeStatValue}>{requests.length}</Text></View>
      <View style={styles.homeStatCard}><Text style={styles.homeStatLabel}>CONFIRMED</Text><Text style={styles.homeStatValue}>{confirmed}</Text></View>
      <View style={styles.homeStatCard}><Text style={styles.homeStatLabel}>COMPLETED</Text><Text style={styles.homeStatValue}>{completed}</Text></View>
      <View style={styles.homeStatCard}><Text style={styles.homeStatLabel}>OPEN TIMES</Text><Text style={styles.homeStatValue}>{futureSlots.filter((slot) => slot.is_open).length}</Text></View>
    </View>
    <View style={styles.card}><Text style={styles.sectionLabel}>PRACTICE ANALYTICS</Text><Text style={styles.sectionTitle}>Session activity</Text>
      {([["Requests", requests.length, "#e29c3e"], ["Confirmed", confirmed, "#328dd3"], ["Completed", completed, "#39ae7d"]] as const).map(([label, amount, color]) => <View style={styles.mobileBarRow} key={label}><Text style={styles.mobileBarLabel}>{label}</Text><View style={styles.mobileBarTrack}><View style={[styles.mobileBarFill, { width: `${amount / maximumActivity * 100}%`, backgroundColor: color }]} /></View><Text style={styles.mobileBarValue}>{amount}</Text></View>)}
      <Text style={styles.smallMuted}>These are GWIZA appointments only.</Text>
    </View>
    <View style={styles.card}><Text style={styles.sectionLabel}>AVAILABILITY</Text><Text style={styles.sectionTitle}>Publish a session time</Text>
      <Field label="Start · local time (YYYY-MM-DDTHH:mm)" value={startTime} onChangeText={setStartTime} placeholder="2026-12-15T14:00" autoCapitalize="none" styles={styles} />
      <Pressable style={styles.primary} onPress={() => void addSlot()} disabled={busy}><Text style={styles.primaryText}>Add 30-minute time slot</Text></Pressable>
      {futureSlots.map((slot) => <View style={styles.memberRow} key={slot.id}><View style={styles.memberCopy}><Text style={styles.chatName}>{mobileDateLabel(slot.starts_at)}</Text><Text style={styles.smallMuted}>{slot.is_open ? "Open for students" : "Booked or closed"}</Text></View>{slot.is_open && <Pressable style={styles.deleteStudentButton} onPress={() => void closeSlot(slot)}><Text style={styles.dangerButtonText}>Remove</Text></Pressable>}</View>)}
    </View>
    <View style={styles.card}><Text style={styles.sectionLabel}>SESSION REQUESTS</Text><Text style={styles.sectionTitle}>{requests.length} awaiting response</Text>
      {appointments.map((item) => <View style={styles.mobileRequestCard} key={item.id}>
        <Text style={styles.chatName}>{students.get(item.student_id)?.display_name ?? "Student"} · {item.status}</Text>
        <Text style={styles.smallMuted}>{slots.find((slot) => slot.id === item.slot_id) ? mobileDateLabel(slots.find((slot) => slot.id === item.slot_id)!.starts_at) : "Appointment requested"}</Text>
        {item.student_message ? <Text style={styles.bodyText}>{item.student_message}</Text> : null}
        <View style={styles.mobileActionRow}>
          <Pressable style={styles.softButton} onPress={() => onOpenChat(item.student_id)}><Text style={styles.softButtonText}>Open chat</Text></Pressable>
          {item.status === "requested" && <><Pressable style={styles.primaryCompact} onPress={() => void updateAppointment(item, "confirmed")} disabled={busy}><Text style={styles.primaryText}>Accept</Text></Pressable><Pressable style={styles.deleteStudentButton} onPress={() => void updateAppointment(item, "declined")} disabled={busy}><Text style={styles.dangerButtonText}>Decline</Text></Pressable></>}
          {item.status === "confirmed" && <Pressable style={styles.primaryCompact} onPress={() => void updateAppointment(item, "completed")} disabled={busy}><Text style={styles.primaryText}>Complete</Text></Pressable>}
        </View>
        {(item.status === "requested" || item.status === "confirmed") && <Field label="Optional Google Meet link" value={meetingLinks[item.id] ?? item.meeting_url ?? ""} onChangeText={(value) => setMeetingLinks((current) => ({ ...current, [item.id]: value }))} autoCapitalize="none" styles={styles} />}
        {item.status === "confirmed" && item.meeting_url && <Pressable onPress={() => void Linking.openURL(item.meeting_url!)}><Text style={styles.linkText}>Open video session</Text></Pressable>}
      </View>)}
      {!appointments.length && <Text style={styles.emptyHint}>No session requests yet.</Text>}
    </View>
    <View style={styles.card}><Text style={styles.sectionLabel}>RECENT MONTHLY PAYMENTS</Text>
      {payments.map((payment) => <View style={styles.memberRow} key={payment.id}><View style={styles.memberCopy}><Text style={styles.chatName}>{payment.period_start.slice(0, 7)} · {payment.status}</Text></View><Text style={styles.paymentValue}>{payment.currency} {Number(payment.amount).toLocaleString()}</Text></View>)}
      {!payments.length && <Text style={styles.emptyHint}>Your monthly payment records will appear here.</Text>}
    </View>
    <Text style={styles.smallMuted}>Google Meet links are added by the psychologist. Automatic Google Calendar/Meet account integration requires separate Google OAuth configuration.</Text>
  </ScrollView>;
}

function MobileAppointments({ backend: client, profile, styles, onError }: {
  backend: SupabaseClient; profile: Profile; styles: ReturnType<typeof makeStyles>; onError: (message: string) => void;
}) {
  const [slots, setSlots] = useState<MobileSlot[]>([]);
  const [people, setPeople] = useState<Map<string, Profile>>(new Map());
  const [appointments, setAppointments] = useState<MobileAppointment[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");
  const load = useCallback(async () => {
    const [slotResult, appointmentResult] = await Promise.all([
      client.from("psychologist_availability").select("id,psychologist_id,starts_at,ends_at,is_open").eq("is_open", true).gt("starts_at", new Date().toISOString()).order("starts_at").limit(100),
      client.from("care_appointments").select("id,slot_id,student_id,psychologist_id,status,student_message,meeting_url,conversation_id,created_at").eq("student_id", profile.id).order("created_at", { ascending: false }).limit(50),
    ]);
    if (slotResult.error) onError(`Available times could not be loaded: ${slotResult.error.message}`);
    else setSlots((slotResult.data ?? []) as MobileSlot[]);
    if (appointmentResult.error) onError(`Session updates could not be loaded: ${appointmentResult.error.message}`);
    else {
      const rows = (appointmentResult.data ?? []) as MobileAppointment[];
      setAppointments(rows);
      const ids = [...new Set([...rows.map((item) => item.psychologist_id), ...((slotResult.data ?? []) as MobileSlot[]).map((slot) => slot.psychologist_id)])];
      if (ids.length) {
        const { data, error } = await client.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").in("id", ids);
        if (error) onError(`Psychologist details could not be loaded: ${error.message}`);
        else setPeople(new Map(((data ?? []) as Profile[]).map((person) => [person.id, person])));
      } else setPeople(new Map());
    }
  }, [client, onError, profile.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let active = true;
    const channel = client.channel(`mobile-student-appointments-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "care_appointments", filter: `student_id=eq.${profile.id}` }, () => { if (active) void load(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "psychologist_availability" }, () => { if (active) void load(); })
      .subscribe();
    const fallback = setInterval(() => { if (active) void load(); }, 45000);
    return () => { active = false; clearInterval(fallback); void client.removeChannel(channel); };
  }, [client, load, profile.id]);

  async function book(slot: MobileSlot) {
    setBusyId(slot.id);
    const { error } = await client.rpc("book_psychologist_session", { target_slot_id: slot.id, request_message: notes[slot.id]?.trim() || null });
    if (error) onError(`Session request could not be sent: ${error.message}`);
    else { setNotes((current) => ({ ...current, [slot.id]: "" })); Alert.alert("Request sent", "The psychologist will respond in GWIZA."); await load(); }
    setBusyId("");
  }

  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>PROFESSIONAL SUPPORT</Text><Text style={styles.pageTitle}>Book a session</Text>
    <Text style={styles.bodyText}>Choose a time offered by a verified psychologist. Your request and note are private.</Text>
    <View style={styles.card}><Text style={styles.sectionTitle}>Available times</Text>
      {slots.map((slot) => <View style={styles.mobileRequestCard} key={slot.id}>
        <Text style={styles.chatName}>{mobileDateLabel(slot.starts_at)}</Text>
        <Text style={styles.smallMuted}>{people.get(slot.psychologist_id)?.display_name ?? "Verified psychologist"}</Text>
        <Field label="Optional note" value={notes[slot.id] ?? ""} onChangeText={(value) => setNotes((current) => ({ ...current, [slot.id]: value }))} styles={styles} />
        <Pressable style={styles.primary} disabled={busyId !== ""} onPress={() => void book(slot)}><Text style={styles.primaryText}>{busyId === slot.id ? "Sending request…" : "Request this time"}</Text></Pressable>
      </View>)}
      {!slots.length && <Text style={styles.emptyHint}>No open times are listed. Check back later or ask a trusted adult for support.</Text>}
    </View>
    <View style={styles.card}><Text style={styles.sectionTitle}>Your session updates</Text>
      {appointments.map((item) => <View style={styles.memberRow} key={item.id}><View style={styles.memberCopy}><Text style={styles.chatName}>{people.get(item.psychologist_id)?.display_name ?? "Psychologist"} · {item.status}</Text><Text style={styles.smallMuted}>{mobileDateLabel(item.created_at)}</Text></View>{item.status === "confirmed" && item.meeting_url && <Pressable style={styles.softButton} onPress={() => void Linking.openURL(item.meeting_url!)}><Text style={styles.softButtonText}>Join</Text></Pressable>}</View>)}
      {!appointments.length && <Text style={styles.emptyHint}>Your requests and confirmations will appear here.</Text>}
    </View>
    <Text style={styles.safetyText}>A session request is not an emergency service. Contact a trusted adult or local emergency support if you need urgent help.</Text>
  </ScrollView>;
}

const mobileReflectionQuestions = [
  "I felt rested enough to manage my day.",
  "I could focus on the things I needed to do.",
  "I felt connected to at least one person.",
  "I could manage the pressure I was feeling.",
  "I had enough energy for my usual activities.",
  "I felt safe where I spent my time.",
  "I could ask someone for support when I needed it.",
  "I had a moment that felt hopeful or enjoyable.",
  "I felt respected by the people around me.",
  "I could take a break when I needed one.",
];
const mobileReflectionOptions = ["Not today", "A little", "Sometimes", "Most of the time"];

function normalizeMobileReflectionAnswers(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key, answer]) =>
    /^\d+$/.test(key) && Number(key) < mobileReflectionQuestions.length
      && typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer < mobileReflectionOptions.length));
}

function MobileAdminDashboard({ backend: client, styles, onError }: {
  backend: SupabaseClient; styles: ReturnType<typeof makeStyles>; onError: (message: string) => void;
}) {
  const [schools, setSchools] = useState<{ id: string; name: string; nesa_code: string | null; registered_user_id: string | null; pending_user_id: string | null; pending_email: string | null }[]>([]);
  const [psychologists, setPsychologists] = useState<Profile[]>([]);
  const [students, setStudents] = useState<Profile[]>([]);
  const [bookableSlots, setBookableSlots] = useState<MobileSlot[]>([]);
  const [slotPsychologists, setSlotPsychologists] = useState<Map<string, Profile>>(new Map());
  const [bookingStudentId, setBookingStudentId] = useState("");
  const [bookingNote, setBookingNote] = useState("");
  const [bookingBusyId, setBookingBusyId] = useState("");
  const [metrics, setMetrics] = useState<Record<string, number>>({});
  const [moods, setMoods] = useState<{ score_1: number | null; score_2: number | null; score_3: number | null; score_4: number | null; score_5: number | null }[]>([]);
  const [sessionStatuses, setSessionStatuses] = useState<Record<string, number>>({});
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [paymentPsychologistId, setPaymentPsychologistId] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentPeriod, setPaymentPeriod] = useState(mobileDateKey(new Date()).slice(0, 7));
  const [selectedSchool, setSelectedSchool] = useState<{ id: string; name: string } | null>(null);
  const [reviewingSchoolId, setReviewingSchoolId] = useState("");
  const [busy, setBusy] = useState(false);
  const [adminTab, setAdminTab] = useState<"overview" | "schools" | "care" | "community">("overview");
  const [memberSearch, setMemberSearch] = useState("");
  const load = useCallback(async () => {
    const [schoolResult, peopleResult, studentResult, metricResult, moodResult, appointmentResult, slotResult] = await Promise.all([
      client.from("schools").select("id,name,nesa_code,registered_user_id,pending_user_id,pending_email").order("name"),
      client.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").eq("role", "psychologist").order("display_name"),
      client.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").eq("role", "student").limit(5000),
      client.rpc("school_dashboard_metrics", { days_back: 30 }),
      client.rpc("admin_school_mood_summary", { days_back: 30 }),
      client.from("care_appointments").select("status"),
      client.from("psychologist_availability").select("id,psychologist_id,starts_at,ends_at,is_open").eq("is_open", true).gt("starts_at", new Date().toISOString()).order("starts_at").limit(100),
    ]);
    if (schoolResult.error) onError(`School accounts could not be loaded: ${schoolResult.error.message}`);
    else setSchools((schoolResult.data ?? []) as typeof schools);
    if (peopleResult.error) onError(`Psychologists could not be loaded: ${peopleResult.error.message}`);
    else setPsychologists((peopleResult.data ?? []) as Profile[]);
    if (studentResult.error) onError(`Student totals could not be loaded: ${studentResult.error.message}`);
    else setStudents((studentResult.data ?? []) as Profile[]);
    if (metricResult.error) onError(`System metrics could not be loaded: ${metricResult.error.message}`);
    else setMetrics(Object.fromEntries((metricResult.data ?? []).map((item: { metric: string; value: number }) => [item.metric, Number(item.value)])));
    if (moodResult.error) onError(`Mood summaries could not be loaded: ${moodResult.error.message}`);
    else setMoods((moodResult.data ?? []) as typeof moods);
    if (appointmentResult.error) onError(`Session totals could not be loaded: ${appointmentResult.error.message}`);
    else setSessionStatuses(Object.fromEntries(["requested", "confirmed", "completed", "declined"].map((status) => [
      status, (appointmentResult.data ?? []).filter((item: { status: string }) => item.status === status).length,
    ])));
    if (slotResult.error) onError(`Available appointment times could not be loaded: ${slotResult.error.message}`);
    else {
      const rows = (slotResult.data ?? []) as MobileSlot[];
      setBookableSlots(rows);
      const ids = [...new Set(rows.map((slot) => slot.psychologist_id))];
      if (ids.length) {
        const { data, error } = await client.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").in("id", ids);
        if (error) onError(`Psychologist names could not be loaded: ${error.message}`);
        else setSlotPsychologists(new Map(((data ?? []) as Profile[]).map((person) => [person.id, person])));
      } else setSlotPsychologists(new Map());
    }
  }, [client, onError]);
  useEffect(() => { void load(); }, [load]);
  async function createPsychologist() {
    setBusy(true);
    try {
      await mobileApiPost(client, "/api/admin/create-psychologist", { displayName: displayName.trim(), email: email.trim(), password });
      setDisplayName(""); setEmail(""); setPassword("");
      Alert.alert("Psychologist account created", "Give the credentials to the psychologist privately. They can change their password after signing in.");
      await load();
    } catch (reason) { onError(reason instanceof Error ? reason.message : "The account could not be created."); }
    finally { setBusy(false); }
  }
  async function deleteSchool() {
    if (!selectedSchool) return;
    setBusy(true);
    try {
      await mobileApiPost(client, "/api/admin/delete-school", { schoolId: selectedSchool.id });
      setSelectedSchool(null);
      await load();
    } catch (reason) { onError(reason instanceof Error ? reason.message : "The school could not be deleted."); }
    finally { setBusy(false); }
  }
  async function reviewSchool(school: typeof schools[number], action: "approve" | "reject") {
    setReviewingSchoolId(school.id);
    try {
      await mobileApiPost(client, "/api/admin/review-school-registration", { schoolId: school.id, action });
      Alert.alert(action === "approve" ? "School approved" : "Request rejected", action === "approve"
        ? `${school.name} approved. The school can now sign in.`
        : `${school.name}'s request and pending account were removed.`);
      await load();
    } catch (reason) { onError(reason instanceof Error ? reason.message : "The school request could not be reviewed."); }
    finally { setReviewingSchoolId(""); }
  }
  async function deletePsychologist(person: Profile) {
    setBusy(true);
    try {
      await mobileApiPost(client, "/api/admin/delete-user", { userId: person.id });
      await load();
    } catch (reason) { onError(reason instanceof Error ? reason.message : "The psychologist could not be deleted."); }
    finally { setBusy(false); }
  }
  async function recordPayment() {
    if (!paymentPsychologistId || !/^\d+(\.\d{1,2})?$/.test(paymentAmount) || Number(paymentAmount) < 0 || !/^\d{4}-\d{2}$/.test(paymentPeriod)) {
      onError("Choose a psychologist, month, and valid non-negative RWF amount.");
      return;
    }
    const [year, month] = paymentPeriod.split("-").map(Number);
    const periodEnd = `${paymentPeriod}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`;
    setBusy(true);
    const { error } = await client.from("psychologist_payments").insert({
      psychologist_id: paymentPsychologistId,
      period_start: `${paymentPeriod}-01`,
      period_end: periodEnd,
      amount: Number(paymentAmount),
      currency: "RWF",
      status: "pending",
    });
    if (error) onError(`Payment record could not be saved: ${error.message}`);
    else { setPaymentAmount(""); Alert.alert("Payment recorded", "The pending monthly payment is now visible in the psychologist's account."); }
    setBusy(false);
  }
  async function bookSession(slot: MobileSlot) {
    if (!bookingStudentId) { onError("Choose a student before booking."); return; }
    setBookingBusyId(slot.id);
    const { error } = await client.rpc("book_psychologist_session", {
      target_slot_id: slot.id,
      request_message: bookingNote.trim() || null,
      target_student_id: bookingStudentId,
    });
    if (error) onError(`Session could not be booked: ${error.message}`);
    else {
      setBookingNote("");
      Alert.alert("Session requested", "The psychologist can now respond to the student and open their private chat.");
      await load();
    }
    setBookingBusyId("");
  }
  const moodBuckets = [1, 2, 3, 4, 5].map((score) => ({
    score,
    count: moods.reduce((sum, item) => sum + (item[`score_${score}` as keyof typeof item] ?? 0), 0),
    visible: moods.some((item) => item[`score_${score}` as keyof typeof item] !== null),
  }));
  const maxMoodCount = Math.max(...moodBuckets.map((item) => item.count), 1);
  const maxSchoolSize = Math.max(...schools.map((school) => students.filter((person) => person.school_id === school.id).length), 1);
  const visibleMembers = [...students, ...psychologists].filter((person) =>
    `${person.display_name} ${person.school ?? ""} ${roleLabel(person.role)}`.toLowerCase().includes(memberSearch.trim().toLowerCase()));
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>GWIZA ADMINISTRATION</Text><Text style={styles.pageTitle}>System overview</Text>
    <View style={styles.adminTabsMobile}>{([
      ["overview", "Overview"], ["schools", "Schools"], ["care", "Care team"], ["community", "Community"],
    ] as const).map(([key, label]) => <Pressable key={key} style={[styles.adminTabMobile, adminTab === key && styles.adminTabMobileActive]} onPress={() => setAdminTab(key)}>
      <Text style={[styles.adminTabMobileText, adminTab === key && styles.adminTabMobileTextActive]}>{label}{key === "schools" && schools.some((school) => school.pending_user_id) ? ` · ${schools.filter((school) => school.pending_user_id).length}` : ""}</Text>
    </Pressable>)}</View>
    {adminTab === "overview" && <>
    <View style={styles.homeStats}>
      {[["SCHOOLS", schools.length], ["STUDENTS", students.length], ["PSYCHOLOGISTS", psychologists.length], ["SESSIONS", metrics.appointments ?? 0], ["REFLECTIONS", metrics.reflections ?? 0], ["CHECK-INS", metrics.checkins ?? 0]].map(([label, amount]) => <View style={styles.homeStatCard} key={label}><Text style={styles.homeStatLabel}>{label}</Text><Text style={styles.homeStatValue}>{amount}</Text></View>)}
    </View>
    <View style={styles.card}><Text style={styles.sectionLabel}>PRIVACY-SUPPRESSED · LAST 30 DAYS</Text><Text style={styles.sectionTitle}>Mood check-ins</Text>
      {moodBuckets.map((item, index) => <View style={styles.mobileBarRow} key={item.score}><Text style={styles.mobileBarLabel}>Level {item.score}</Text><View style={styles.mobileBarTrack}><View style={[styles.mobileBarFill, { width: `${item.count / maxMoodCount * 100}%`, backgroundColor: ["#398dce", "#36ae83", "#e4ae43", "#e27959", "#aa73dc"][index] }]} /></View><Text style={styles.mobileBarValue}>{item.visible ? item.count : "—"}</Text></View>)}
      <Text style={styles.smallMuted}>Counts under five are suppressed. This is not a diagnosis.</Text>
    </View>
    </>}
    {adminTab === "schools" && <>
    <View style={styles.card}><Text style={styles.sectionLabel}>SCHOOL ENROLMENT</Text><Text style={styles.sectionTitle}>Students by participating school</Text>
      {schools.map((school, index) => {
        const count = students.filter((person) => person.school_id === school.id).length;
        return <View style={styles.mobileBarRow} key={school.id}><Text style={styles.mobileBarLabel} numberOfLines={1}>{school.name}</Text><View style={styles.mobileBarTrack}><View style={[styles.mobileBarFill, { width: `${count / maxSchoolSize * 100}%`, backgroundColor: ["#398dce", "#36ae83", "#aa73dc", "#e4ae43", "#e27959"][index % 5] }]} /></View><Text style={styles.mobileBarValue}>{count}</Text></View>;
      })}
    </View>
    </>}
    {adminTab === "care" && <>
    <View style={styles.card}><Text style={styles.sectionLabel}>CARE ACTIVITY · LAST 30 DAYS</Text><Text style={styles.sectionTitle}>Session pipeline</Text>
      {([["Requests", sessionStatuses.requested ?? 0, "#e29c3e"], ["Confirmed", sessionStatuses.confirmed ?? 0, "#328dd3"], ["Completed", sessionStatuses.completed ?? 0, "#39ae7d"], ["Declined", sessionStatuses.declined ?? 0, "#aa72df"]] as const).map(([label, count, color]) => <View style={styles.mobileBarRow} key={label}><Text style={styles.mobileBarLabel}>{label}</Text><View style={styles.mobileBarTrack}><View style={[styles.mobileBarFill, { width: `${count / Math.max(...Object.values(sessionStatuses), 1) * 100}%`, backgroundColor: color }]} /></View><Text style={styles.mobileBarValue}>{count}</Text></View>)}
    </View>
    <View style={styles.card}><Text style={styles.sectionLabel}>CARE COORDINATION</Text><Text style={styles.sectionTitle}>Book for a student</Text>
      <Text style={styles.smallMuted}>Select a student, then an open psychologist time. The request belongs to that student.</Text>
      {students.map((student) => <Pressable key={student.id} style={[styles.memberRow, bookingStudentId === student.id && styles.reflectionChoiceSelected]} onPress={() => setBookingStudentId(student.id)}><View style={styles.memberCopy}><Text style={styles.chatName} translate={false}>{student.display_name}</Text><Text style={styles.smallMuted} translate={false}>{student.school ?? "Participating school"}</Text></View><Text style={styles.smallMuted}>{bookingStudentId === student.id ? "Selected" : "Choose"}</Text></Pressable>)}
      {!students.length && <Text style={styles.emptyHint}>Students appear here when schools add accounts.</Text>}
      {bookingStudentId ? <Field label="Optional note for psychologist" value={bookingNote} onChangeText={setBookingNote} styles={styles} /> : null}
      {bookableSlots.map((slot) => <View style={styles.mobileRequestCard} key={slot.id}><Text style={styles.chatName}>{mobileDateLabel(slot.starts_at)}</Text><Text style={styles.smallMuted}>{slotPsychologists.get(slot.psychologist_id)?.display_name ?? "Verified psychologist"}</Text><Pressable style={styles.primary} disabled={!bookingStudentId || bookingBusyId !== ""} onPress={() => void bookSession(slot)}><Text style={styles.primaryText}>{bookingBusyId === slot.id ? "Sending request…" : "Book for selected student"}</Text></Pressable></View>)}
      {!bookableSlots.length && <Text style={styles.emptyHint}>No psychologist times are currently open.</Text>}
    </View>
    </>}
    {adminTab === "schools" && <>
    <View style={styles.card}><Text style={styles.sectionTitle}>Participating schools · {schools.length}</Text>
      <Text style={styles.smallMuted}>Verify pending requests using a known school contact before approving. No email code is sent.</Text>
      {schools.map((school) => <View style={styles.memberRow} key={school.id}><View style={styles.memberCopy}><Text style={styles.chatName}>{school.name}</Text><Text style={styles.smallMuted}>{school.registered_user_id ? "Registered" : school.pending_user_id ? `Awaiting review · ${school.pending_email ?? "email unavailable"}` : "Not registered"} · {school.nesa_code ? `NESA ${school.nesa_code}` : "Code unconfirmed"}</Text></View>
        {school.pending_user_id && <View style={{ flexDirection: "row", gap: 6 }}>
          <Pressable style={styles.softButton} disabled={Boolean(reviewingSchoolId)} onPress={() => Alert.alert("Approve school access?", `First verify ${school.name} using a known school contact. Approving gives this account access to the school portal.`, [{ text: "Cancel" }, { text: "Approve", onPress: () => void reviewSchool(school, "approve") }])}><Text style={styles.softButtonText}>{reviewingSchoolId === school.id ? "Working…" : "Approve"}</Text></Pressable>
          <Pressable style={styles.deleteStudentButton} disabled={Boolean(reviewingSchoolId)} onPress={() => Alert.alert("Reject school request?", `This permanently deletes the pending account for ${school.name}.`, [{ text: "Cancel" }, { text: "Reject", style: "destructive", onPress: () => void reviewSchool(school, "reject") }])}><Text style={styles.dangerButtonText}>Reject</Text></Pressable>
        </View>}
        {school.registered_user_id && <Pressable style={styles.deleteStudentButton} onPress={() => setSelectedSchool(school)}><Text style={styles.dangerButtonText}>Danger zone</Text></Pressable>}</View>)}
    </View>
    </>}
    {adminTab === "care" && <>
    <View style={styles.card}><Text style={styles.sectionLabel}>TRUSTED PROFESSIONALS</Text><Text style={styles.sectionTitle}>Create psychologist account</Text>
      <Field label="Full name" value={displayName} onChangeText={setDisplayName} styles={styles} />
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" styles={styles} />
      <Field label="Temporary password · 8 characters minimum" value={password} onChangeText={setPassword} secureTextEntry styles={styles} />
      <Pressable style={styles.primary} disabled={busy || !displayName.trim() || !email.trim() || password.length < 8} onPress={() => void createPsychologist()}><Text style={styles.primaryText}>Create verified account</Text></Pressable>
    </View>
    <View style={styles.card}><Text style={styles.sectionLabel}>PAYROLL</Text><Text style={styles.sectionTitle}>Record a monthly payment</Text>
      <Text style={styles.smallMuted}>Selected: {psychologists.find((person) => person.id === paymentPsychologistId)?.display_name ?? "Choose a psychologist below"}</Text>
      {psychologists.map((person) => <Pressable key={person.id} style={styles.softButton} onPress={() => setPaymentPsychologistId(person.id)}><Text style={styles.softButtonText} translate={false}>{paymentPsychologistId === person.id ? "Selected · " : ""}{person.display_name}</Text></Pressable>)}
      <Field label="Month (YYYY-MM)" value={paymentPeriod} onChangeText={setPaymentPeriod} placeholder="2026-12" styles={styles} />
      <Field label="Amount · RWF" value={paymentAmount} onChangeText={setPaymentAmount} keyboardType="decimal-pad" styles={styles} />
      <Pressable style={styles.primary} onPress={() => void recordPayment()} disabled={busy || !paymentPsychologistId || !paymentAmount}><Text style={styles.primaryText}>Save pending payment</Text></Pressable>
    </View>
    </>}
    {adminTab === "community" && <View style={styles.card}>
      <Text style={styles.sectionLabel}>COMMUNITY ACCOUNTS</Text><Text style={styles.sectionTitle}>Students and professionals</Text>
      <Field label="Search by name, school, or role" value={memberSearch} onChangeText={setMemberSearch} styles={styles} />
      {visibleMembers.map((person) => <View style={styles.memberRow} key={person.id}><View style={styles.memberCopy}><Text style={styles.chatName} translate={false}>{person.display_name}</Text><Text style={styles.smallMuted} translate={false}>{person.school ?? roleLabel(person.role)}</Text></View><Text style={styles.adminMemberRole}>{roleLabel(person.role)}</Text>{person.role === "psychologist" && <Pressable style={styles.deleteStudentButton} onPress={() => Alert.alert("Delete psychologist?", `${person.display_name}'s account and sessions will be permanently deleted.`, [{ text: "Cancel" }, { text: "Delete", style: "destructive", onPress: () => void deletePsychologist(person) }])}><Text style={styles.dangerButtonText}>Delete</Text></Pressable>}</View>)}
      {!visibleMembers.length && <Text style={styles.emptyHint}>{memberSearch ? "No accounts match your search." : "No student or psychologist accounts yet."}</Text>}
    </View>}
    <MobileConfirmDialog visible={Boolean(selectedSchool)} title="Danger zone: delete school?" message={`${selectedSchool?.name ?? "This school"}, its school account and every student account and record will be permanently removed.`} confirmLabel={busy ? "Deleting…" : "Delete school"} styles={styles} onCancel={() => setSelectedSchool(null)} onConfirm={() => void deleteSchool()} />
  </ScrollView>;
}

function MobileHomeDashboard({ backend: client, profile, styles, onlineIds, onNavigate, onOpenProfessional }: {
  backend: SupabaseClient;
  profile: Profile;
  styles: ReturnType<typeof makeStyles>;
  onlineIds: Set<string>;
  onNavigate: (screen: Screen) => void;
  onOpenProfessional: (person: Profile) => void;
}) {
  const [checkins, setCheckins] = useState<{ score: number; created_at: string }[]>([]);
  const [professionals, setProfessionals] = useState<Profile[]>([]);
  const [journalCount, setJournalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let active = true;
    let refreshTimeout: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      try {
        const [checkinResult, journalResult, professionalResult] = await Promise.all([
          client.from("mood_checkins").select("score,created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(120),
          client.from("diary_entries").select("id", { count: "exact", head: true }).eq("user_id", profile.id),
          client.from("profiles").select("id,display_name,role,school,avatar_url").eq("role", "psychologist").neq("id", profile.id).order("display_name").limit(32),
        ]);
        if (checkinResult.error) throw checkinResult.error;
        if (journalResult.error) throw journalResult.error;
        if (!active) return;
        setCheckins((checkinResult.data ?? []) as { score: number; created_at: string }[]);
        setJournalCount(journalResult.count ?? 0);
        if (professionalResult.error) {
          setLoadError(`Verified psychologists could not be loaded: ${professionalResult.error.message}`);
        } else {
          setProfessionals((professionalResult.data ?? []) as Profile[]);
          setLoadError("");
        }
      } catch (reason) {
        if (active) setLoadError(reason instanceof Error ? reason.message : "Your overview could not be refreshed.");
      } finally {
        if (active) setLoading(false);
      }
    };
    const scheduleRefresh = () => {
      if (refreshTimeout !== null) clearTimeout(refreshTimeout);
      refreshTimeout = setTimeout(() => { if (active) void refresh(); }, 180);
    };
    void refresh();
    const channel = client.channel(`mobile-home-overview-${profile.id}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "mood_checkins", filter: `user_id=eq.${profile.id}`,
      }, scheduleRefresh)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "diary_entries", filter: `user_id=eq.${profile.id}`,
      }, scheduleRefresh)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "profiles",
      }, scheduleRefresh)
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setLoadError("Live overview updates are temporarily unavailable; this view will keep checking.");
        }
      });
    const fallbackTimer = setInterval(() => { if (active) void refresh(); }, 45000);
    return () => {
      active = false;
      if (refreshTimeout) clearTimeout(refreshTimeout);
      clearInterval(fallbackTimer);
      void client.removeChannel(channel);
    };
  }, [client, profile.id]);

  const today = new Date();
  const todayKey = mobileDateKey(today);
  const series = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);
    const byDay = new Map<string, number>();
    for (const entry of checkins) {
      const key = mobileDateKey(new Date(entry.created_at));
      if (!byDay.has(key)) byDay.set(key, entry.score);
    }
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return {
        key: mobileDateKey(date),
        label: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date),
        score: byDay.get(mobileDateKey(date)) ?? null,
      };
    });
  }, [checkins]);
  const lastSevenDays = new Date();
  lastSevenDays.setHours(0, 0, 0, 0);
  lastSevenDays.setDate(lastSevenDays.getDate() - 6);
  const checksThisWeek = checkins.filter((entry) => new Date(entry.created_at) >= lastSevenDays).length;
  const todayCheckin = checkins.find((entry) => mobileDateKey(new Date(entry.created_at)) === todayKey);
  const todayMood = todayCheckin ? moods.find((mood) => mood.score === todayCheckin.score) : null;
  const streak = mobileCheckinStreak(checkins);
  const firstName = profile.display_name.trim().split(/\s+/)[0] || "there";
  const hour = today.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const chartDescription = series.map((item) => `${item.label}: ${item.score === null ? "no check-in" : `${item.score} of 5`}`).join(", ");

  return (
    <ScrollView style={styles.page} contentContainerStyle={[styles.pageContent, styles.homePageContent]}>
      <Text style={styles.eyebrow}>YOUR SPACE, AT YOUR PACE</Text>
      <Text style={styles.pageTitle}>{greeting}, {firstName}</Text>
      <Text style={[styles.bodyText, styles.homeIntro]}>Your week, at a glance.</Text>

      <View style={styles.homeHero}>
        <View pointerEvents="none" style={styles.homeHeroLineOne} />
        <View pointerEvents="none" style={styles.homeHeroLineTwo} />
        <Text style={styles.homeHeroKicker}>A LITTLE CARE, EVERY DAY</Text>
        <Text style={styles.homeHeroTitle}>{todayMood ? `Today: ${todayMood.label.toLowerCase()}.` : "A moment for how today feels."}</Text>
        <Text style={styles.homeHeroCopy}>{todayMood ? "Your private check-in is saved." : "One private check-in. No pressure."}</Text>
        <Pressable style={styles.homeHeroButton} onPress={() => onNavigate("checkin")} accessibilityRole="button">
          <Text style={styles.homeHeroButtonText}>{todayMood ? "Open check-in  →" : "Check in  →"}</Text>
        </Pressable>
        <View style={styles.homeHeroOrb} pointerEvents="none"><Text style={styles.homeHeroHeart}>♡</Text></View>
      </View>

      <Pressable style={styles.homeSupportCallout} onPress={() => onNavigate("messages")} accessibilityRole="button">
        <Text style={styles.homeSupportIcon}>✚</Text>
        <View style={styles.homeSupportCopy}><Text style={styles.homeSupportTitle}>Talk with a verified psychologist</Text><Text style={styles.homeSupportCaption}>Browse professional support at your pace.</Text></View>
        <Text style={styles.homeActionArrow}>›</Text>
      </Pressable>

      <View style={styles.homeStats}>
        <View style={styles.homeStatCard}><Text style={styles.homeStatIcon}>◷</Text><View style={styles.homeStatCopy}><Text style={styles.homeStatLabel}>CHECK-INS · LAST 7 DAYS</Text><Text style={styles.homeStatValue}>{loading ? "—" : `${checksThisWeek} / 7`}</Text><Text style={styles.homeStatCaption}>little moments for you</Text></View></View>
        <View style={styles.homeStatCard}><Text style={[styles.homeStatIcon, styles.homeJournalIcon]}>▤</Text><View style={styles.homeStatCopy}><Text style={styles.homeStatLabel}>PRIVATE JOURNAL</Text><Text style={styles.homeStatValue}>{loading ? "—" : journalCount}</Text><Text style={styles.homeStatCaption}>{journalCount === 1 ? "reflection saved" : "reflections saved"}</Text></View></View>
        <View style={styles.homeStatCard}><Text style={[styles.homeStatIcon, styles.homeStreakIcon]}>✦</Text><View style={styles.homeStatCopy}><Text style={styles.homeStatLabel}>CHECK-IN STREAK</Text><Text style={styles.homeStatValue}>{loading ? "—" : streak}</Text><Text style={styles.homeStatCaption}>{streak === 1 ? "day in a row" : "days in a row"}</Text></View></View>
      </View>

      <View style={styles.card}>
        <View style={styles.homeSectionHeading}>
          <View><Text style={styles.sectionLabel}>PROFESSIONAL SUPPORT</Text><Text style={styles.sectionTitle}>Verified psychologists</Text></View>
          <Pressable style={styles.smallAction} onPress={() => onNavigate("messages")}><Text style={styles.smallActionText}>Connect</Text></Pressable>
        </View>
        {professionals.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.homeProfessionalList}>
            {professionals.map((person) => {
              const online = onlineIds.has(person.id);
              return <Pressable key={person.id} style={styles.homeProfessionalCard} onPress={() => onOpenProfessional(person)} accessibilityRole="button" accessibilityLabel={`Start a chat with verified psychologist ${person.display_name}`}>
                <View style={styles.homeProfessionalAvatarWrap}>
                  <View style={styles.homeProfessionalAvatar}>
                    {person.avatar_url ? <Image source={{ uri: person.avatar_url }} style={styles.homeProfessionalPhoto} /> : <Text style={styles.chatAvatarText}>{person.display_name.slice(0, 1).toUpperCase()}</Text>}
                  </View>
                  {online && <View style={styles.homeProfessionalDot} />}
                </View>
                <Text style={styles.homeProfessionalName} numberOfLines={1} translate={false}>{person.display_name}</Text>
                <Text style={styles.homeProfessionalRole} numberOfLines={1}>{person.school || "Verified psychologist"}</Text>
                <Text style={[styles.homeProfessionalStatus, online && styles.homeProfessionalStatusOnline]}>{online ? "Online now" : "Verified"}</Text>
              </Pressable>;
            })}
          </ScrollView>
        ) : <Text style={styles.emptyHint}>{loading ? "Finding verified psychologists…" : loadError ? "The psychologist list is temporarily unavailable." : "Verified psychologists will appear here when they join GWIZA."}</Text>}
      </View>

      <View style={styles.card}>
        <View style={styles.homeSectionHeading}>
          <View><Text style={styles.sectionLabel}>YOUR LAST 7 DAYS</Text><Text style={styles.sectionTitle}>Your check-in rhythm</Text></View>
          <Pressable style={styles.smallAction} onPress={() => onNavigate("checkin")}><Text style={styles.smallActionText}>Check in</Text></Pressable>
        </View>
        {loading ? <Text style={styles.emptyHint}>Loading your private check-ins…</Text> : series.some((item) => item.score !== null) ? (
          <>
            <View style={styles.homeChart} accessibilityRole="image" accessibilityLabel={`Self-reported mood check-ins, 1 means heavy and 5 means good. ${chartDescription}`}>
              {series.map((item) => (
                <View style={styles.homeChartDay} key={item.key}>
                  <Text style={styles.homeChartScore}>{item.score ?? "—"}</Text>
                  <View style={styles.homeChartTrack}>
                    {item.score !== null && <View style={[styles.homeChartBar, { height: `${item.score * 20}%` }]} />}
                  </View>
                  <Text style={styles.homeChartLabel}>{item.label}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.homeChartFoot}>1 = heavy · 5 = good · only your check-ins are shown, not a diagnosis.</Text>
          </>
        ) : (
          <View style={styles.homeChartEmpty}>
            <Text style={styles.homeEmptyGlyph}>⌁</Text>
            <Text style={styles.sectionTitle}>{checkins.length ? "No check-ins in the last seven days." : "Your rhythm starts with one check-in."}</Text>
            <Text style={styles.smallMuted}>{checkins.length ? "Your earlier check-ins remain in your personal history." : "Your own check-ins will appear here. Nothing is filled in for you."}</Text>
            <Pressable style={styles.smallAction} onPress={() => onNavigate("checkin")}><Text style={styles.smallActionText}>Start a check-in</Text></Pressable>
          </View>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionLabel}>WHEN YOU'RE READY</Text>
        <Text style={styles.sectionTitle}>Choose your next step</Text>
        <View style={styles.homeActionList}>
          <Pressable style={styles.homeActionRow} onPress={() => onNavigate("journal")}><Text style={styles.homeActionGlyph}>▤</Text><View style={styles.homeActionCopy}><Text style={styles.homeActionTitle}>Write it out</Text><Text style={styles.smallMuted}>Your journal is private to you.</Text></View><Text style={styles.homeActionArrow}>›</Text></Pressable>
          <Pressable style={styles.homeActionRow} onPress={() => onNavigate("messages")}><Text style={[styles.homeActionGlyph, styles.homeChatGlyph]}>◌</Text><View style={styles.homeActionCopy}><Text style={styles.homeActionTitle}>Find a listening ear</Text><Text style={styles.smallMuted}>Connect with your community.</Text></View><Text style={styles.homeActionArrow}>›</Text></Pressable>
        </View>
      </View>
      {loadError ? <Text style={styles.homeDataError} accessibilityRole="alert">{loadError}</Text> : null}
      <Text style={styles.safetyText}>Your journal and check-ins are private to you. GWIZA offers peer support, not diagnosis or emergency care.</Text>
    </ScrollView>
  );
}

function MobileMessages({ backend: client, profile, styles, colors, homeVersion, onlineIds, pendingProfessionalId, onContactHandled, onChatOpenChange, onError }: { backend: SupabaseClient; profile: Profile; styles: ReturnType<typeof makeStyles>; colors: Palette; homeVersion: number; onlineIds: Set<string>; pendingProfessionalId: string; onContactHandled: (id: string) => void; onChatOpenChange: (open: boolean) => void; onError: (message: string) => void }) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [people, setPeople] = useState<Profile[]>([]);
  const [active, setActive] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [myMessageIds, setMyMessageIds] = useState<Set<string>>(() => new Set());
  const [reactions, setReactions] = useState<Record<string, Reaction[]>>({});
  const [delivery, setDelivery] = useState<Record<string, Delivery>>({});
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [actionMessageId, setActionMessageId] = useState("");
  const [reactionPickerId, setReactionPickerId] = useState("");
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [forwardId, setForwardId] = useState("");
  const [editId, setEditId] = useState("");
  const [editDraft, setEditDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showGroup, setShowGroup] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupPeople, setGroupPeople] = useState<string[]>([]);
  const [actionChat, setActionChat] = useState<Chat | null>(null);
  const [actionChatTitle, setActionChatTitle] = useState("");
  const [confirmDeleteChat, setConfirmDeleteChat] = useState<Chat | null>(null);
  const [confirmDeleteMessageId, setConfirmDeleteMessageId] = useState("");
  const paneOpacity = useRef(new Animated.Value(0)).current;
  const paneOffset = useRef(new Animated.Value(7)).current;
  const messageScroll = useRef<ScrollViewInstance | null>(null);
  const busyRef = useRef(false);
  const pendingProfessionalRef = useRef("");
  const suppressChatOpen = useRef(false);
  const shouldStickToBottom = useRef(true);
  const messageEmojis = ["👍", "❤️", "😂", "😮", "😢", "🙏", "✨", "🎉", "💚", "🤗", "😔", "👏"];
  const draftKey = active ? `gwiza-chat-draft-${profile.id}-${active.id}` : null;
  const [draftReadyKey, setDraftReadyKey] = useState("");
  useEffect(() => { onChatOpenChange(Boolean(active)); }, [active, onChatOpenChange]);
  useEffect(() => {
    if (!active) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setActive(null);
      return true;
    });
    return () => subscription.remove();
  }, [active]);
  useEffect(() => {
    let activeRequest = true;
    setDraftReadyKey("");
    if (!draftKey) {
      setDraft("");
      return () => { activeRequest = false; };
    }
    void SecureStore.getItemAsync(draftKey).then((saved) => {
      if (activeRequest) {
        setDraft(saved ?? "");
        setDraftReadyKey(draftKey);
      }
    }).catch((reason: unknown) => {
      if (activeRequest) {
        onError(reason instanceof Error ? reason.message : "Could not restore your message draft.");
        setDraftReadyKey(draftKey);
      }
    });
    return () => { activeRequest = false; };
  }, [draftKey, onError]);
  useEffect(() => {
    if (!draftKey || draftReadyKey !== draftKey) return;
    const operation = draft ? SecureStore.setItemAsync(draftKey, draft) : SecureStore.deleteItemAsync(draftKey);
    void operation.catch((reason: unknown) => onError(reason instanceof Error ? reason.message : "Could not save your message draft."));
  }, [draft, draftKey, draftReadyKey, onError]);
  useEffect(() => {
    setActive(null);
    setActionMessageId("");
    setReactionPickerId("");
    setShowEmojiPicker(false);
  }, [homeVersion]);
  useEffect(() => {
    paneOpacity.setValue(0);
    paneOffset.setValue(7);
    const transition = Animated.parallel([
      Animated.timing(paneOpacity, { toValue: 1, duration: 170, useNativeDriver: true }),
      Animated.timing(paneOffset, { toValue: 0, duration: 170, useNativeDriver: true }),
    ]);
    transition.start();
    return () => transition.stop();
  }, [active?.id, paneOffset, paneOpacity]);
  const load = useCallback(async (showRefreshing = false) => {
    if (showRefreshing) setRefreshing(true);
    try {
      const { data: memberData, error: memberError } = await client.from("conversation_members").select("conversation_id,display_name").eq("user_id", profile.id);
      if (memberError) onError(memberError.message);
      const ids = (memberData ?? []).map((item) => item.conversation_id as string);
      if (ids.length) {
        const { data, error } = await client.from("conversations").select("id,title,kind,created_at,created_by").in("id", ids).order("created_at", { ascending: false });
        if (error) onError(error.message);
        const partnerNames = new Map((memberData ?? []).map((item) => [item.conversation_id as string, item.display_name as string | null]));
        setChats(((data ?? []) as Chat[]).map((chat) => chat.kind === "direct"
          ? { ...chat, title: partnerNames.get(chat.id) ?? chat.title }
          : chat));
      } else setChats([]);
      if (profile.role === "psychologist") {
        const { data: appointmentRows, error: appointmentError } = await client.from("care_appointments").select("student_id").eq("psychologist_id", profile.id);
        if (appointmentError) onError(appointmentError.message);
        const studentIds = [...new Set((appointmentRows ?? []).map((item) => item.student_id as string))];
        if (studentIds.length) {
          const { data, error } = await client.from("profiles").select("id,display_name,role,school,school_id,avatar_url").in("id", studentIds);
          if (error) onError(error.message);
          setPeople((data ?? []) as Profile[]);
        } else setPeople([]);
      } else if (profile.role === "school" && profile.school_id) {
        setPeople([]);
      } else {
        const [professionalResult, memberResult] = await Promise.all([
          client.from("profiles").select("id,display_name,role,school,school_id,avatar_url").eq("role", "psychologist").neq("id", profile.id).order("display_name").limit(32),
          client.from("profiles").select("id,display_name,role,school,school_id,avatar_url").eq("role", "student").neq("id", profile.id).order("display_name").limit(80),
        ]);
        if (professionalResult.error) onError(professionalResult.error.message);
        if (memberResult.error) onError(memberResult.error.message);
        setPeople([...(professionalResult.data ?? []), ...(memberResult.data ?? [])] as Profile[]);
      }
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "The community list could not be refreshed.");
    } finally {
      if (showRefreshing) setRefreshing(false);
    }
  }, [client, onError, profile.id]);
  useEffect(() => { void load(true); }, [load]);
  useEffect(() => {
    if (!pendingProfessionalId) {
      pendingProfessionalRef.current = "";
      return;
    }
    if (pendingProfessionalRef.current === pendingProfessionalId) return;
    const person = people.find((item) => item.id === pendingProfessionalId);
    if (!person) return;
    pendingProfessionalRef.current = pendingProfessionalId;
    onContactHandled("");
    void openPerson(person);
  }, [onContactHandled, pendingProfessionalId, people]);
  useEffect(() => {
    let active = true;
    let refreshTimeout: ReturnType<typeof setTimeout>;
    const scheduleLoad = () => {
      clearTimeout(refreshTimeout);
      refreshTimeout = setTimeout(() => { if (active) void load(); }, 180);
    };
    const channel = client.channel(`mobile-workspace-data-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, scheduleLoad)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "conversation_members", filter: `user_id=eq.${profile.id}`,
      }, scheduleLoad)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, scheduleLoad)
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          onError("Live community updates are temporarily unavailable; this view will keep checking.");
        }
      });
    const fallbackTimer = setInterval(() => { if (active) void load(); }, 45000);
    return () => {
      active = false;
      clearTimeout(refreshTimeout);
      clearInterval(fallbackTimer);
      void client.removeChannel(channel);
    };
  }, [client, load, onError, profile.id]);

  async function refreshInteractions(conversationId: string) {
    const [reactionResult, deliveryResult, ownedResult] = await Promise.all([
      client.rpc("get_gwiza_reaction_summary", { target_conversation_id: conversationId }),
      client.rpc("get_gwiza_delivery_summary", { target_conversation_id: conversationId }),
      client.rpc("get_gwiza_my_message_ids", { target_conversation_id: conversationId }),
    ]);
    if (reactionResult.error) onError(reactionResult.error.message);
    else {
      const byMessage: Record<string, Reaction[]> = {};
      for (const reaction of (reactionResult.data ?? []) as Reaction[]) (byMessage[reaction.message_id] ??= []).push(reaction);
      setReactions(byMessage);
    }
    if (deliveryResult.error) onError(deliveryResult.error.message);
    else setDelivery(Object.fromEntries(((deliveryResult.data ?? []) as Delivery[]).map((item) => [item.message_id, item])));
    if (ownedResult.error) onError(ownedResult.error.message);
    else setMyMessageIds(new Set(((ownedResult.data ?? []) as { message_id: string }[]).map((item) => item.message_id)));
  }

  async function markConversationRead(conversationId: string) {
    const { error } = await client.rpc("mark_gwiza_conversation_read", { target_conversation_id: conversationId });
    if (error) onError(error.message);
    else await refreshInteractions(conversationId);
  }

  useEffect(() => {
    if (!active) return;
    let alive = true;
    let realtimeUnavailable = false;
    const fields = "id,sender_id,sender_alias,body,created_at,edited_at,is_forwarded,reply_to_id";
    const refreshMessages = async () => {
      const { data, error } = await client.from("messages").select(fields).eq("conversation_id", active.id).order("created_at", { ascending: true }).limit(200);
      if (!alive) return;
      if (error) onError(`Messages could not be refreshed: ${error.message}`);
      else {
        setMessages((data ?? []) as Message[]);
        await markConversationRead(active.id);
      }
    };
    void refreshMessages();
    const channel = client.channel(`mobile-chat-${active.id}`).on("postgres_changes", {
      event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${active.id}`,
    }, (payload) => {
      const message = payload.new as Message;
      setMessages((items) => items.some((item) => item.id === message.id) ? items : [...items, message]);
      void markConversationRead(active.id);
    }).on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${active.id}`,
    }, (payload) => {
      const updated = payload.new as Message;
      setMessages((items) => items.map((item) => item.id === updated.id ? { ...item, body: updated.body, edited_at: updated.edited_at } : item));
    }).on("postgres_changes", {
      event: "DELETE", schema: "public", table: "messages", filter: `conversation_id=eq.${active.id}`,
    }, (payload) => {
      const removedId = (payload.old as { id?: string }).id;
      if (removedId) setMessages((items) => items.filter((item) => item.id !== removedId));
    }).subscribe((status) => {
      if (status === "SUBSCRIBED") realtimeUnavailable = false;
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        realtimeUnavailable = true;
        if (alive) onError("Live chat updates are reconnecting; messages will refresh periodically.");
      }
    });
    const interactionTimer = setInterval(() => {
      void refreshInteractions(active.id);
      if (realtimeUnavailable) void refreshMessages();
    }, 8000);
    return () => { alive = false; clearInterval(interactionTimer); void client.removeChannel(channel); };
  }, [active?.id, active?.kind, profile.id]);

  async function openPerson(person: { id: string; display_name: string; role: string }) {
    const { data, error } = await client.rpc("open_direct_conversation", { other_user: person.id });
    if (error) { onError(error.message); return; }
    setMessages([]);
    setActive({ id: data as string, title: person.display_name, kind: "direct", created_at: new Date().toISOString() });
  }
  async function createGroup() {
    const name = groupName.trim();
    if (!name) { onError("Give your support circle a name first."); return; }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const { data, error } = await client.rpc("create_gwiza_group", {
        group_title: name,
        invited_user_ids: groupPeople,
      });
      if (error) { onError(error.message); return; }
      const chat: Chat = {
        id: data as string,
        title: name,
        kind: "group",
        created_at: new Date().toISOString(),
        created_by: profile.id,
      };
      setShowGroup(false);
      setGroupName("");
      setGroupPeople([]);
      setChats((items) => [chat, ...items.filter((item) => item.id !== chat.id)]);
      setActive(chat);
      await load();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "The group could not be created.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function send() {
    if (!active || !draftReadyKey || draftReadyKey !== draftKey || !draft.trim() || busy) return;
    setBusy(true);
    const { data, error } = await client.from("messages").insert({
      conversation_id: active.id, sender_id: profile.id, body: draft.trim(), reply_to_id: replyTo?.id ?? null,
    }).select("id,sender_id,sender_alias,body,created_at,edited_at,is_forwarded,reply_to_id").single();
    if (error) onError(error.message);
    else {
      setDraft("");
      setReplyTo(null);
      setMessages((items) => items.some((item) => item.id === data.id) ? items : [...items, data as Message]);
      void refreshInteractions(active.id);
    }
    setBusy(false);
  }

  async function reactTo(messageId: string, emoji: string) {
    const { error } = await client.rpc("toggle_gwiza_message_reaction", { target_message_id: messageId, selected_emoji: emoji });
    if (error) onError(error.message);
    else if (active) await refreshInteractions(active.id);
    setReactionPickerId("");
    setActionMessageId("");
  }
  async function saveEdit() {
    const body = editDraft.trim();
    if (!editId || !body) return;
    const { data, error } = await client.rpc("edit_gwiza_message", { target_message_id: editId, replacement_body: body });
    if (error) onError(error.message);
    else {
      setMessages((items) => items.map((item) => item.id === editId ? { ...item, body, edited_at: data as string } : item));
      setEditId("");
      setEditDraft("");
    }
  }
  async function deleteMessage(messageId: string) {
    const { error } = await client.rpc("delete_gwiza_message", { target_message_id: messageId });
    if (error) onError(error.message);
    else setMessages((items) => items.filter((item) => item.id !== messageId));
    setActionMessageId("");
  }
  async function deleteChat(chat: Chat) {
    const { error } = await client.from("conversations").delete().eq("id", chat.id);
    if (error) onError(error.message);
    else {
      if (active?.id === chat.id) setActive(null);
      setChats((items) => items.filter((item) => item.id !== chat.id));
      await load();
    }
  }
  async function renameSchoolCircle(chat: Chat) {
    const title = actionChatTitle.trim();
    if (!title) { onError("Enter a name for the school chat."); return; }
    const { error } = await client.from("conversations").update({ title }).eq("id", chat.id);
    if (error) onError(`School chat name could not be updated: ${error.message}`);
    else { setActionChat(null); await load(); }
  }
  async function forwardMessage(destinationId: string) {
    if (!active || !forwardId || !destinationId) return;
    const { error } = await client.rpc("forward_gwiza_message", {
      source_message_id: forwardId,
      destination_conversation_id: destinationId,
    });
    if (error) onError(error.message);
    setForwardId("");
  }

  if (active) return (
    <Animated.View style={{ flex: 1, opacity: paneOpacity, transform: [{ translateY: paneOffset }] }}>
    <KeyboardAvoidingView style={styles.mobileChat} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={styles.chatTop}><Pressable onPress={() => setActive(null)} style={styles.backButton}><Text style={styles.backText}>‹</Text></Pressable><View style={styles.chatTopText}><Text style={styles.sectionTitle}>{active.kind === "anonymous" ? "The anonymous circle" : active.title ?? "Support chat"}</Text><Text style={styles.smallMuted}>{active.kind === "anonymous" ? "Anonymous" : "Private chat"}</Text></View><LanguageButton styles={styles} /></View>
      {active.kind === "anonymous" && <Text style={styles.anonBanner}>Anonymous chat · keep this space private.</Text>}
      <ScrollView
        ref={messageScroll}
        style={styles.chatScroll}
        contentContainerStyle={styles.chatContent}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => {
          const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
          shouldStickToBottom.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 72;
        }}
        onContentSizeChange={() => {
          if (shouldStickToBottom.current) messageScroll.current?.scrollToEnd({ animated: true });
        }}
      >
        {messages.length === 0 && <View style={styles.chatEmptyState}><Text style={styles.chatEmptyTitle}>No messages yet</Text></View>}
        {messages.map((message) => {
          const mine = myMessageIds.has(message.id);
          const quotedMessage = message.reply_to_id ? messages.find((item) => item.id === message.reply_to_id) : null;
          const status = delivery[message.id];
          const mayEdit = mine && Date.now() - new Date(message.created_at).getTime() <= 15 * 60 * 1000;
          return (
            <View key={message.id} style={[styles.messageRow, mine ? styles.messageRowMine : styles.messageRowOther]}>
              <View style={[styles.messageBubble, mine ? styles.myBubble : styles.theirBubble]}>
                <Pressable onPress={() => { setActionMessageId(""); setReactionPickerId(""); setShowEmojiPicker(false); }} onLongPress={() => { setActionMessageId(message.id); setReactionPickerId(""); }} delayLongPress={300}>
                  {active.kind === "anonymous" && !mine && message.sender_alias ? <Text style={styles.messageAlias} translate={false}>{message.sender_alias}</Text> : null}
                  {message.is_forwarded ? <Text style={styles.forwardedText}>↗ Forwarded</Text> : null}
                  {quotedMessage ? <Text style={styles.replyQuote} numberOfLines={2} translate={false}>↩ {quotedMessage.body}</Text> : null}
                  <Text style={[styles.messageText, mine && styles.myMessageText]} translate={false}>{message.body}</Text>
                </Pressable>
                {message.edited_at ? <Text style={styles.messageEdited}>Edited</Text> : null}
                {(reactions[message.id]?.length ?? 0) > 0 && <View style={styles.reactionRow}>{reactions[message.id]?.map((reaction) => <Pressable key={reaction.emoji} style={[styles.reactionChip, reaction.reacted_by_me && styles.reactionChipActive]} onPress={() => void reactTo(message.id, reaction.emoji)}><Text style={styles.reactionEmoji}>{reaction.emoji}</Text><Text style={styles.reactionCount}>{reaction.reaction_count}</Text></Pressable>)}</View>}
                <View style={styles.messageMeta}><Text style={[styles.messageTime, mine && styles.myMessageText]}>{new Date(message.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</Text>{message.edited_at ? <Text style={styles.messageEdited}>edited</Text> : null}{mine ? <Text style={[styles.readTicks, status && status.recipient_count > 0 && status.read_count >= status.recipient_count && styles.readTicksActive]}>✓✓</Text> : null}<Pressable onPress={() => setActionMessageId(actionMessageId === message.id ? "" : message.id)} hitSlop={8}><Text style={styles.messageMore}>···</Text></Pressable></View>
              </View>
              {actionMessageId === message.id && <View style={styles.messageActions}>
                <Pressable style={styles.messageAction} onPress={() => setReactionPickerId(reactionPickerId === message.id ? "" : message.id)}><Text style={styles.messageActionText}>☺ React</Text></Pressable>
                <Pressable style={styles.messageAction} onPress={() => { setReplyTo(message); setActionMessageId(""); }}><Text style={styles.messageActionText}>↩ Reply</Text></Pressable>
                <Pressable style={styles.messageAction} onPress={() => { setForwardId(message.id); setActionMessageId(""); }}><Text style={styles.messageActionText}>↗ Forward</Text></Pressable>
                {mayEdit && <Pressable style={styles.messageAction} onPress={() => { setEditId(message.id); setEditDraft(message.body); setActionMessageId(""); }}><Text style={styles.messageActionText}>✎ Edit</Text></Pressable>}
                {mine && <Pressable style={styles.messageAction} onPress={() => { setConfirmDeleteMessageId(message.id); setActionMessageId(""); }}><Text style={styles.messageActionDanger}>Delete</Text></Pressable>}
              </View>}
              {reactionPickerId === message.id && <ScrollView horizontal style={styles.reactionPicker} contentContainerStyle={styles.reactionPickerContent} showsHorizontalScrollIndicator={false}>{messageEmojis.map((emoji) => <Pressable key={emoji} style={styles.emojiButton} onPress={() => void reactTo(message.id, emoji)}><Text style={styles.emojiText}>{emoji}</Text></Pressable>)}</ScrollView>}
            </View>
          );
        })}
      </ScrollView>
      {replyTo && <View style={styles.replyingBanner}><Text style={styles.replyingText} numberOfLines={1}>Replying to: {replyTo.body}</Text><Pressable onPress={() => setReplyTo(null)}><Text style={styles.cancelReply}>×</Text></Pressable></View>}
      {showEmojiPicker && <ScrollView horizontal style={styles.composerEmojiPicker} contentContainerStyle={styles.reactionPickerContent} showsHorizontalScrollIndicator={false}>{messageEmojis.map((emoji) => <Pressable key={emoji} style={styles.emojiButton} onPress={() => { setDraft((text) => `${text}${emoji}`); setShowEmojiPicker(false); }}><Text style={styles.emojiText}>{emoji}</Text></Pressable>)}</ScrollView>}
      <View style={styles.composer}><Pressable style={styles.composerEmojiButton} onPress={() => { setActionMessageId(""); setReactionPickerId(""); setShowEmojiPicker(!showEmojiPicker); }}><Text style={styles.composerEmojiText}>☺</Text></Pressable><TextInput style={styles.composerInput} value={draftReadyKey === draftKey ? draft : ""} onChangeText={setDraft} onFocus={() => { setShowEmojiPicker(false); setActionMessageId(""); setReactionPickerId(""); }} editable={Boolean(draftKey && draftReadyKey === draftKey)} placeholder="Write what feels right…" placeholderTextColor={colors.muted} maxLength={4000} multiline /><Pressable style={styles.sendButton} onPress={() => void send()} disabled={draftReadyKey !== draftKey || !draft.trim() || busy}><Text style={styles.sendText}>↑</Text></Pressable></View>
      <Modal visible={Boolean(editId)} transparent animationType="fade" onRequestClose={() => setEditId("")}>
        <View style={styles.modalBackdrop}><View style={styles.modalCard}><Text style={styles.sectionTitle}>Edit message</Text><TextInput style={[styles.input, styles.editMessageInput]} value={editDraft} onChangeText={setEditDraft} multiline maxLength={4000} autoFocus /><View style={styles.modalActions}><Pressable style={styles.softButton} onPress={() => setEditId("")}><Text style={styles.softButtonText}>Cancel</Text></Pressable><Pressable style={styles.primary} onPress={() => void saveEdit()} disabled={!editDraft.trim()}><Text style={styles.primaryText}>Save edit</Text></Pressable></View></View></View>
      </Modal>
      <Modal visible={Boolean(forwardId)} transparent animationType="fade" onRequestClose={() => setForwardId("")}>
        <View style={styles.modalBackdrop}><View style={styles.modalCard}><Text style={styles.sectionTitle}>Forward message</Text><Text style={styles.smallMuted}>Choose a conversation to share this message with.</Text><ScrollView style={styles.memberList}>{chats.filter((chat) => chat.id !== active.id).map((chat) => <Pressable key={chat.id} style={styles.memberOption} onPress={() => void forwardMessage(chat.id)}><Text style={styles.chatName}>{chat.title ?? (chat.kind === "anonymous" ? "The anonymous circle" : "Support group")}</Text><Text style={styles.rowArrow}>›</Text></Pressable>)}</ScrollView><Pressable style={styles.softButton} onPress={() => setForwardId("")}><Text style={styles.softButtonText}>Cancel</Text></Pressable></View></View>
      </Modal>
      <MobileConfirmDialog
        visible={Boolean(confirmDeleteMessageId)}
        title="Delete this message?"
        message="This removes the message for everyone in this conversation. This cannot be undone."
        confirmLabel="Delete message"
        styles={styles}
        onCancel={() => setConfirmDeleteMessageId("")}
        onConfirm={() => {
          const messageId = confirmDeleteMessageId;
          setConfirmDeleteMessageId("");
          if (messageId) void deleteMessage(messageId);
        }}
      />
    </KeyboardAvoidingView>
    </Animated.View>
  );

  return (
    <>
    <Animated.View style={{ flex: 1, opacity: paneOpacity, transform: [{ translateY: paneOffset }] }}>
    <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
      <View style={styles.sectionHeading}><View><Text style={styles.eyebrow}>YOUR SUPPORT SPACE</Text><Text style={styles.pageTitle}>Messages</Text></View>{profile.role !== "school" && <Pressable style={styles.smallAction} onPress={() => setShowGroup(true)}><Text style={styles.smallActionText}>＋ Group</Text></Pressable>}</View>
      <Pressable style={styles.refreshLine} onPress={() => void load(true)}><Text style={styles.smallMuted}>{refreshing ? "Refreshing…" : "Tap to refresh your support circle"}</Text></Pressable>
      <Text style={styles.sectionLabel}>YOUR CONVERSATIONS</Text>
      {chats.map((chat) => {
        const canDelete = chat.kind === "group"
          ? chat.created_by === profile.id || profile.role === "admin"
          : chat.kind === "direct" && chat.created_by === profile.id;
        return (
          <View style={styles.chatRowWrap} key={chat.id}>
            <Pressable
              style={[styles.chatRow, styles.chatRowInside]}
              onPress={() => {
                if (suppressChatOpen.current) { suppressChatOpen.current = false; return; }
                setMessages([]);
                setActive(chat);
              }}
              onLongPress={() => {
                if (!canDelete) return;
                suppressChatOpen.current = true;
                setActionChat(chat);
                setActionChatTitle(chat.title ?? "");
                setTimeout(() => { suppressChatOpen.current = false; }, 800);
              }}
              delayLongPress={350}
              accessibilityHint={canDelete ? "Long press for conversation actions" : undefined}
            >
              <View style={[styles.chatAvatar, chat.kind === "anonymous" && styles.anonAvatar]}><Text style={styles.chatAvatarText}>{chat.kind === "anonymous" ? "◌" : (chat.title ?? "G").slice(0, 1).toUpperCase()}</Text></View>
              <View style={styles.chatRowText}><Text style={styles.chatName}>{chat.title ?? (chat.kind === "anonymous" ? "The anonymous circle" : "Support chat")}</Text><Text style={styles.smallMuted}>{chat.kind === "anonymous" ? "Share without your name" : chat.kind === "group" ? "Group conversation" : "Private chat"}</Text></View>
              <Text style={styles.rowArrow}>›</Text>
            </Pressable>
            {canDelete && <Pressable style={styles.chatRowMore} onPress={() => { setActionChat(chat); setActionChatTitle(chat.title ?? ""); }} accessibilityRole="button" accessibilityLabel="Conversation actions"><Text style={styles.messageMore}>···</Text></Pressable>}
          </View>
        );
      })}
      {!chats.length && <Text style={styles.emptyHint}>Your anonymous support circle will appear here after the database is set up.</Text>}
      {profile.role === "student" && <>
        <Text style={[styles.sectionLabel, styles.peopleLabel]}>VERIFIED PSYCHOLOGISTS</Text>
        {people.filter((person) => person.role === "psychologist").map((person) => <Pressable key={person.id} style={styles.chatRow} onPress={() => void openPerson(person)} accessibilityLabel={`${person.display_name}, verified psychologist${onlineIds.has(person.id) ? ", online" : ""}`}><View style={styles.personAvatarWrap}><View style={styles.personAvatar}>{person.avatar_url ? <Image source={{ uri: person.avatar_url }} style={styles.personPhoto} /> : <Text style={styles.chatAvatarText}>{person.display_name.slice(0, 1).toUpperCase()}</Text>}</View>{onlineIds.has(person.id) && <View style={styles.onlineDot} />}</View><View style={styles.chatRowText}><Text style={styles.chatName} translate={false}>{person.display_name}</Text><Text style={styles.smallMuted} translate={false}>{person.school || "Verified GWIZA professional"}</Text></View><Text style={styles.rowArrow}>›</Text></Pressable>)}
        {!people.some((person) => person.role === "psychologist") && <Text style={styles.emptyHint}>No verified psychologists are listed yet.</Text>}
        <Text style={[styles.sectionLabel, styles.peopleLabel]}>STUDENTS & COMMUNITY</Text>
        {people.filter((person) => person.role === "student").map((person) => <Pressable key={person.id} style={styles.chatRow} onPress={() => void openPerson(person)} accessibilityLabel={`${person.display_name}${onlineIds.has(person.id) ? ", online" : ""}`}><View style={styles.personAvatarWrap}><View style={styles.personAvatar}><Text style={styles.chatAvatarText}>{person.display_name.slice(0, 1).toUpperCase()}</Text></View>{onlineIds.has(person.id) && <View style={styles.onlineDot} />}</View><View style={styles.chatRowText}><Text style={styles.chatName} translate={false}>{person.display_name}</Text><Text style={styles.smallMuted}>GWIZA student</Text></View><Text style={styles.rowArrow}>›</Text></Pressable>)}
      </>}
      {profile.role === "psychologist" && <><Text style={[styles.sectionLabel, styles.peopleLabel]}>STUDENTS WITH REQUESTS</Text>
        {people.map((person) => <Pressable key={person.id} style={styles.chatRow} onPress={() => void openPerson(person)}><View style={styles.personAvatar}><Text style={styles.chatAvatarText}>{person.display_name.slice(0, 1).toUpperCase()}</Text></View><View style={styles.chatRowText}><Text style={styles.chatName} translate={false}>{person.display_name}</Text><Text style={styles.smallMuted}>Session request or appointment</Text></View><Text style={styles.rowArrow}>›</Text></Pressable>)}
      </>}
      <Text style={styles.safetyText}>Peer support is not professional or emergency care. Ask a trusted adult or school counsellor for help when you need it.</Text>
    </ScrollView>
    </Animated.View>
    <Modal visible={showGroup} transparent animationType="fade" onRequestClose={() => setShowGroup(false)}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.sectionTitle}>Start a support circle</Text>
          <Text style={styles.smallMuted}>Choose a name and invite people from your community.</Text>
          <TextInput style={styles.input} value={groupName} onChangeText={setGroupName} placeholder="A welcoming group name" placeholderTextColor={colors.muted} maxLength={70} />
          <Text style={styles.sectionLabel}>INVITE MEMBERS</Text>
          <ScrollView style={styles.memberList} nestedScrollEnabled>
            {people.map((person) => <Pressable key={person.id} style={styles.memberOption} onPress={() => setGroupPeople((ids) => ids.includes(person.id) ? ids.filter((id) => id !== person.id) : [...ids, person.id])}><Text style={[styles.memberCheck, groupPeople.includes(person.id) && styles.memberCheckOn]}>{groupPeople.includes(person.id) ? "✓" : ""}</Text><Text style={styles.chatName} translate={false}>{person.display_name}</Text></Pressable>)}
          </ScrollView>
          <View style={styles.modalActions}><Pressable style={styles.softButton} onPress={() => setShowGroup(false)}><Text style={styles.softButtonText}>Cancel</Text></Pressable><Pressable style={styles.primary} onPress={() => void createGroup()} disabled={busy}><Text style={styles.primaryText}>{busy ? "Creating…" : "Create group"}</Text></Pressable></View>
        </View>
      </View>
    </Modal>
    <Modal visible={Boolean(actionChat)} transparent animationType="fade" onRequestClose={() => setActionChat(null)}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.sectionTitle}>Conversation actions</Text>
          <Text style={styles.smallMuted}>{actionChat?.title ?? "Support conversation"}</Text>
          {profile.role === "school" && actionChat?.kind === "anonymous" && actionChat.created_by === profile.id && <>
            <Text style={styles.smallMuted}>Manage this school's anonymous student space.</Text>
            <TextInput style={styles.input} value={actionChatTitle} onChangeText={setActionChatTitle} placeholder="Anonymous student space" placeholderTextColor={colors.muted} maxLength={70} />
            <Pressable style={styles.primary} onPress={() => actionChat && void renameSchoolCircle(actionChat)}><Text style={styles.primaryText}>Save chat name</Text></Pressable>
          </>}
          <Pressable style={styles.dangerButton} onPress={() => {
            setConfirmDeleteChat(actionChat);
            setActionChat(null);
          }}><Text style={styles.dangerButtonText}>{profile.role === "school" && actionChat?.kind === "anonymous" ? "Delete school chat" : "Delete chat"}</Text></Pressable>
          <Pressable style={styles.softButton} onPress={() => setActionChat(null)}><Text style={styles.softButtonText}>Cancel</Text></Pressable>
        </View>
      </View>
    </Modal>
    <MobileConfirmDialog
      visible={Boolean(confirmDeleteChat)}
      title="Delete this chat?"
      message="This permanently deletes the conversation and its messages for everyone. This cannot be undone."
      confirmLabel="Delete chat"
      styles={styles}
      onCancel={() => setConfirmDeleteChat(null)}
      onConfirm={() => {
        const chat = confirmDeleteChat;
        setConfirmDeleteChat(null);
        if (chat) void deleteChat(chat);
      }}
    />
    </>
  );
}

function MobileCheckin({ backend: client, profile, styles, colors }: { backend: SupabaseClient; profile: Profile; styles: ReturnType<typeof makeStyles>; colors: Palette }) {
  const [score, setScore] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [history, setHistory] = useState<{ score: number; created_at: string }[]>([]);
  const [hasMoodToday, setHasMoodToday] = useState(false);
  const [hasReflectionToday, setHasReflectionToday] = useState(false);
  const [loadingToday, setLoadingToday] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const today = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`;
  const draftKey = `gwiza-checkin-draft-${profile.id}-${today}`;
  const [draftReadyKey, setDraftReadyKey] = useState("");
  const done = hasMoodToday && hasReflectionToday;
  const answeredCount = Object.keys(answers).length;
  useEffect(() => {
    let active = true;
    const loadHistory = async () => {
      const [historyResult, reflectionResult] = await Promise.all([
        client.from("mood_checkins").select("score,created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(14),
        client.from("daily_reflections").select("answers").eq("student_id", profile.id).eq("reflection_date", today).maybeSingle(),
      ]);
      if (!active) return;
      if (historyResult.error) setMessage(`Your check-in history could not be loaded: ${historyResult.error.message}`);
      if (reflectionResult.error) setMessage(`Today's reflection could not be loaded: ${reflectionResult.error.message}`);
      const items = (historyResult.data ?? []) as typeof history;
      setHistory(items);
      const todayMood = items.find((item) => new Date(item.created_at).toDateString() === new Date().toDateString());
      setHasMoodToday(Boolean(todayMood));
      if (todayMood) setScore((current) => current ?? todayMood.score);
      setHasReflectionToday(Boolean(reflectionResult.data));
      const savedAnswers = normalizeMobileReflectionAnswers(reflectionResult.data?.answers);
      setAnswers(savedAnswers);
      setHasReflectionToday(Object.keys(savedAnswers).length === mobileReflectionQuestions.length);
      setLoadingToday(false);
    };
    void loadHistory();
    const channel = client.channel(`mobile-checkins-live-${profile.id}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "mood_checkins", filter: `user_id=eq.${profile.id}`,
      }, () => { void loadHistory(); })
      .on("postgres_changes", {
        event: "*", schema: "public", table: "daily_reflections", filter: `student_id=eq.${profile.id}`,
      }, () => { void loadHistory(); })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setMessage("Live check-in updates are temporarily unavailable.");
        }
      });
    const fallbackTimer = setInterval(() => { if (active) void loadHistory(); }, 45000);
    return () => {
      active = false;
      clearInterval(fallbackTimer);
      void client.removeChannel(channel);
    };
  }, [client, profile.id, today]);
  useEffect(() => {
    let active = true;
    setDraftReadyKey("");
    void SecureStore.getItemAsync(draftKey).then((saved) => {
      if (!active || !saved) return;
      const draft = JSON.parse(saved) as { score?: unknown; note?: unknown; tags?: unknown; answers?: unknown };
      if ((draft.score === null || (typeof draft.score === "number" && moods.some((mood) => mood.score === draft.score)))
        && typeof draft.note === "string" && Array.isArray(draft.tags)) {
        setScore(typeof draft.score === "number" ? draft.score : null);
        setNote(draft.note);
        setTags(draft.tags.filter((tag): tag is string => typeof tag === "string"));
        setAnswers(normalizeMobileReflectionAnswers(draft.answers));
      } else setMessage("A saved check-in draft couldn't be restored because its format was invalid.");
    }).catch((reason: unknown) => {
      if (active) setMessage(reason instanceof Error ? reason.message : "Could not restore your check-in draft.");
    }).finally(() => {
      if (active) setDraftReadyKey(draftKey);
    });
    return () => { active = false; };
  }, [draftKey]);
  useEffect(() => {
    if (draftReadyKey !== draftKey) return;
    const operation = done || (!score && !note && !tags.length && !answeredCount)
      ? SecureStore.deleteItemAsync(draftKey)
      : SecureStore.setItemAsync(draftKey, JSON.stringify({ score, note, tags, answers }));
    void operation.catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Could not save your check-in draft."));
  }, [answers, answeredCount, done, draftKey, draftReadyKey, note, score, tags]);
  async function save() {
    if (!score) { setMessage("Choose the feeling closest to today. There is no wrong answer."); return; }
    if (answeredCount !== mobileReflectionQuestions.length) { setMessage("Choose one response for each of the 10 short prompts."); return; }
    if (!profile.school_id) { setMessage("Your school connection is missing. Ask your school administrator to check your account."); return; }
    setBusy(true);
    setMessage("");
    let moodWasAlreadySaved = hasMoodToday;
    try {
      if (!hasMoodToday) {
        const { error } = await client.from("mood_checkins").insert({ user_id: profile.id, score, tags, note: note.trim() || null });
        if (error) throw error;
        setHasMoodToday(true);
        setHistory((items) => [{ score, created_at: new Date().toISOString() }, ...items]);
        moodWasAlreadySaved = true;
      }
      const { error } = await client.from("daily_reflections").upsert({
        student_id: profile.id, school_id: profile.school_id, reflection_date: today, answers,
      }, { onConflict: "student_id,reflection_date" });
      if (error) throw error;
      setHasReflectionToday(true);
      setMessage("Your daily check-in and reflection are saved privately.");
      Alert.alert("Daily pause saved", "Your check-in and reflection are complete for today.");
    } catch (reason) {
      setMessage(`${moodWasAlreadySaved ? "Your reflection was not saved" : "Your check-in could not be saved"}: ${reason instanceof Error ? reason.message : "Please try again."}`);
    } finally {
      setBusy(false);
    }
  }
  const supportOptions = ["Rest a little", "Talk to someone", "Get outside", "Ask for school help", "Enjoy a small win", "Take things slowly", "Not sure yet"];
  const reflectionTones = [styles.reflectionToneOne, styles.reflectionToneTwo, styles.reflectionToneThree, styles.reflectionToneFour];
  const moodTones = [styles.moodToneOne, styles.moodToneTwo, styles.moodToneThree, styles.moodToneFour, styles.moodToneFive];
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>ONE PRIVATE DAILY PAUSE</Text><Text style={styles.pageTitle}>How's today?</Text><Text style={styles.bodyText}>A quick feeling check and a few gentle prompts, all in one place. No grades, pressure, or wrong answers.</Text>
    <View style={styles.card}>
      <View style={styles.reflectionPrivacy}><Text style={styles.smallMuted}>Your school: {profile.school ?? "Ask your school administrator to confirm your school."}{"\n"}School staff can see your student account and school-level totals, but not your individual mood, answers, notes, or private journal. Small-group patterns are suppressed.</Text></View>
      <Text style={styles.sectionTitle}>If today had a feeling, which fits?</Text><Text style={styles.smallMuted}>Pick the closest one, even if it is complicated.</Text>
      <View style={styles.moods}>{moods.map((mood) => <Pressable key={mood.score} style={[styles.moodOption, moodTones[mood.score - 1], score === mood.score && styles.moodSelected]} onPress={() => setScore(mood.score)} disabled={!draftReadyKey || done || hasMoodToday || loadingToday} accessibilityRole="button" accessibilityState={{ selected: score === mood.score }}><Text style={styles.moodFace}>{mood.face}</Text><Text style={[styles.moodLabel, score === mood.score && styles.greenText]}>{mood.label}</Text></Pressable>)}</View>
      {score && <Text style={styles.moodHint}>{moods.find((mood) => mood.score === score)?.label === "Heavy" ? "You don't need to carry a hard moment by yourself." : "Every feeling is allowed to be here."}</Text>}
      <Text style={[styles.label, styles.noteCaption]}>WHAT COULD MAKE TODAY A LITTLE KINDER?</Text>
      <View style={styles.supportChips}>{supportOptions.map((option) => <Pressable key={option} style={[styles.supportChip, tags.includes(option) && styles.supportChipActive]} onPress={() => setTags((current) => current.includes(option) ? current.filter((tag) => tag !== option) : [...current, option])} disabled={!draftReadyKey || done || hasMoodToday || loadingToday}><Text style={[styles.supportChipText, tags.includes(option) && styles.greenText]}>{option}</Text></Pressable>)}</View>
      {tags.length > 0 && <View style={styles.nextStep}><Text style={styles.promptLabel}>A GENTLE NEXT STEP</Text><Text style={styles.promptText}>If it feels right, you could try: {tags[0].toLowerCase()}.</Text></View>}
      <Text style={[styles.label, styles.noteCaption]}>ANYTHING TO REMEMBER? · OPTIONAL</Text>
      <TextInput style={[styles.input, styles.noteInput]} multiline value={note} onChangeText={setNote} editable={Boolean(draftReadyKey === draftKey && !done && !hasMoodToday && !loadingToday)} placeholder="A thought, a small win, or nothing at all." placeholderTextColor={colors.muted} maxLength={1000} />
      <View style={styles.dailyReflectionHeading}><View style={styles.memberCopy}><Text style={styles.sectionLabel}>A FEW GENTLE PROMPTS</Text><Text style={styles.sectionTitle}>Notice how your day has been.</Text><Text style={styles.smallMuted}>One tap per line. This isn't a test, and no score is calculated.</Text></View><Text style={styles.reflectionProgress}>{answeredCount}/10</Text></View>
      {mobileReflectionQuestions.map((question, index) => <View style={styles.mobileReflectionQuestion} key={question}>
        <Text style={styles.chatName}>{String(index + 1).padStart(2, "0")} · {question}</Text>
        <View style={styles.reflectionChoices}>
          {mobileReflectionOptions.map((option, value) => <Pressable key={option} style={[styles.reflectionChoice, reflectionTones[value], answers[String(index)] === value && styles.reflectionChoiceSelected]} onPress={() => setAnswers((current) => ({ ...current, [String(index)]: value }))} disabled={done || loadingToday} accessibilityRole="radio" accessibilityState={{ selected: answers[String(index)] === value }}>
            <Text style={[styles.reflectionChoiceText, answers[String(index)] === value && styles.roleTextActive]}>{option}</Text>
          </Pressable>)}
        </View>
      </View>)}
      <Pressable style={[styles.primary, (busy || done || loadingToday) && styles.disabled]} onPress={() => void save()} disabled={busy || done || loadingToday}><Text style={styles.primaryText}>{done ? "Daily pause complete ✓" : busy ? "Saving…" : hasMoodToday ? "Finish today's reflection  →" : "Save today's check-in  →"}</Text></Pressable>
      {message ? <Text style={styles.successText}>{message}</Text> : null}
      {loadingToday && <Text style={styles.draftStatus}>Loading today's saved check-in…</Text>}
      {!done && <Text style={styles.draftStatus}>{draftReadyKey === draftKey && (score || tags.length || note || answeredCount) ? "Unfinished answers are saved securely on this device." : "Your unfinished answers stay on this device."}</Text>}
      <Text style={styles.privateText}>This is an original, non-diagnostic reflection—not a clinically validated assessment.</Text>
    </View>
    <View style={styles.card}><Text style={styles.sectionLabel}>RECENT CHECK-INS</Text>{history.slice(0, 5).map((item) => <View key={item.created_at}><View style={styles.historyRow}><Text>{moods.find((mood) => mood.score === item.score)?.face}</Text><Text style={styles.smallMuted}>{new Date(item.created_at).toLocaleDateString()}</Text><Text style={styles.historyMood}>{moods.find((mood) => mood.score === item.score)?.label}</Text></View></View>)}</View>
    <Text style={styles.safetyText}>Your note is private to you. If something feels too big to handle alone, reach out to a trusted person.</Text>
  </ScrollView>;
}

function MobileJournal({ backend: client, profile, styles, colors, onError }: { backend: SupabaseClient; profile: Profile; styles: ReturnType<typeof makeStyles>; colors: Palette; onError: (message: string) => void }) {
  type Entry = { id: string; title: string; content: string; created_at: string };
  const [entries, setEntries] = useState<Entry[]>([]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("What helped you feel a little more like yourself?");
  const [selectedPath, setSelectedPath] = useState("unwind");
  const [busy, setBusy] = useState(false);
  const prompts = [
    { id: "unwind", label: "Unwind", text: "What do you wish someone understood about today?" },
    { id: "bright", label: "Small bright spot", text: "What helped you feel a little more like yourself?" },
    { id: "tomorrow", label: "For tomorrow", text: "What is one small thing you want to make room for tomorrow?" },
  ];
  const draftKey = `gwiza-journal-draft-${profile.id}-${editing ?? "new"}`;
  const [draftReadyKey, setDraftReadyKey] = useState("");
  const load = useCallback(async () => {
    const { data, error } = await client.from("diary_entries").select("id,title,content,created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(30);
    if (error) onError(error.message);
    else setEntries((data ?? []) as Entry[]);
  }, [client, onError, profile.id]);
  useEffect(() => {
    let active = true;
    void load();
    const channel = client.channel(`mobile-journal-live-${profile.id}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "diary_entries", filter: `user_id=eq.${profile.id}`,
      }, () => { if (active) void load(); })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          onError("Live journal updates are temporarily unavailable.");
        }
      });
    const fallbackTimer = setInterval(() => { if (active) void load(); }, 45000);
    return () => {
      active = false;
      clearInterval(fallbackTimer);
      void client.removeChannel(channel);
    };
  }, [client, load, onError, profile.id]);
  useEffect(() => {
    let active = true;
    setDraftReadyKey("");
    void SecureStore.getItemAsync(draftKey).then((saved) => {
      if (!active) return;
      if (saved) {
        const draft = JSON.parse(saved) as { title?: unknown; content?: unknown };
        if (typeof draft.title === "string" && typeof draft.content === "string") {
          setTitle(draft.title);
          setContent(draft.content);
        } else onError("A saved journal draft couldn't be restored because its format was invalid.");
      } else if (editing) {
        const entry = entries.find((item) => item.id === editing);
        setTitle(entry?.title ?? "");
        setContent(entry?.content ?? "");
      } else {
        setTitle("");
        setContent("");
      }
      setDraftReadyKey(draftKey);
    }).catch((reason: unknown) => {
      if (active) {
        onError(reason instanceof Error ? reason.message : "Could not restore your journal draft.");
        setDraftReadyKey(draftKey);
      }
    });
    return () => { active = false; };
  }, [draftKey, editing, onError]);
  useEffect(() => {
    if (draftReadyKey !== draftKey) return;
    const operation = title || content
      ? SecureStore.setItemAsync(draftKey, JSON.stringify({ title, content }))
      : SecureStore.deleteItemAsync(draftKey);
    void operation.catch((reason: unknown) => onError(reason instanceof Error ? reason.message : "Could not save your journal draft."));
  }, [content, draftKey, draftReadyKey, onError, title]);
  async function save() {
    if (!content.trim()) { Alert.alert("A little reflection", "Write a few words before saving."); return; }
    setBusy(true);
    try {
      const result = editing
        ? await client.from("diary_entries").update({ title: title.trim() || "A little reflection", content: content.trim() }).eq("id", editing)
        : await client.from("diary_entries").insert({ user_id: profile.id, title: title.trim() || "A little reflection", content: content.trim() });
      if (result.error) { onError(result.error.message); return; }
      const savedDraftKey = draftKey;
      try { await SecureStore.deleteItemAsync(savedDraftKey); } catch (reason) { onError(reason instanceof Error ? reason.message : "Could not clear the saved journal draft."); }
      setTitle(""); setContent(""); setEditing(null); await load();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "Could not save your reflection.");
    } finally {
      setBusy(false);
    }
  }
  function choosePath(id: string) {
    const path = prompts.find((item) => item.id === id);
    if (path) { setSelectedPath(path.id); setPrompt(path.text); }
  }
  function newReflection() {
    if (editing) { setEditing(null); setTitle(""); setContent(""); }
    choosePath(prompts[Math.floor(Math.random() * prompts.length)].id);
  }
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>A PRIVATE PLACE TO UNWIND</Text><Text style={styles.pageTitle}>Your journal</Text><Text style={styles.bodyText}>Write for yourself. Nothing has to be perfect.</Text>
    <View style={styles.card}>
      <View style={styles.journalHeading}><Text style={styles.sectionTitle}>{editing ? "Your reflection" : "A new page"}</Text><Pressable onPress={newReflection}><Text style={styles.linkText}>＋ New</Text></Pressable></View>
      {!editing && <>
        <View style={styles.journalPaths}>{prompts.map((path) => <Pressable key={path.id} style={[styles.journalPath, selectedPath === path.id && styles.journalPathActive]} onPress={() => choosePath(path.id)}><Text style={[styles.journalPathText, selectedPath === path.id && styles.greenText]}>{path.label}</Text></Pressable>)}</View>
        <View style={styles.promptCard}><Text style={styles.promptLabel}>✳  A GENTLE PROMPT</Text><Text style={styles.promptText}>{prompt}</Text></View>
      </>}
      <TextInput style={styles.input} value={title} onChangeText={setTitle} editable={draftReadyKey === draftKey} placeholder="Give today a name…" placeholderTextColor={colors.muted} maxLength={80} />
      <TextInput style={[styles.input, styles.journalInput]} value={content} onChangeText={setContent} editable={draftReadyKey === draftKey} placeholder="Start anywhere. A moment, a thought, a feeling…" placeholderTextColor={colors.muted} multiline maxLength={10000} textAlignVertical="top" />
      <Pressable style={[styles.primary, (busy || draftReadyKey !== draftKey) && styles.disabled]} onPress={() => void save()} disabled={busy || draftReadyKey !== draftKey}><Text style={styles.primaryText}>{busy ? "Saving…" : "Save reflection   ✓"}</Text></Pressable>
      <Text style={styles.privateText}>🔒 Private to your account</Text><Text style={styles.draftStatus}>{draftReadyKey === draftKey && (title || content) ? "Draft saved securely on this device." : "Drafts save on this device as you write."}</Text>
      <Text style={styles.wordCount}>{content.trim() ? content.trim().split(/\s+/).length : 0} words · {content.length}/10,000</Text>
    </View>
    <Text style={styles.sectionLabel}>PAST REFLECTIONS</Text>
    {entries.map((entry) => <Pressable style={styles.entryRow} key={entry.id} onPress={() => { setEditing(entry.id); setTitle(entry.title); setContent(entry.content); }}><View style={styles.chatRowText}><Text style={styles.chatName} translate={false}>{entry.title}</Text><Text style={styles.smallMuted} numberOfLines={2} translate={false}>{entry.content}</Text><Text style={styles.entryDate}>{new Date(entry.created_at).toLocaleDateString()}</Text></View><Text style={styles.rowArrow}>›</Text></Pressable>)}
  </ScrollView>;
}

function MobileProfile({ backend: client, profile, session, styles, colors, onSignOut, onError }: {
  backend: SupabaseClient; profile: Profile; session: Session; styles: ReturnType<typeof makeStyles>;
  colors: Palette; onSignOut: () => void; onError: (message: string) => void;
}) {
  const [name, setName] = useState(profile.display_name);
  const [school, setSchool] = useState(profile.school ?? "");
  const [avatarUrl, setAvatarUrl] = useState(profile.avatar_url);
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  async function saveProfile() {
    setBusy(true);
    const { error } = await client.from("profiles").update({ display_name: name.trim(), school: school.trim() || null }).eq("id", profile.id);
    if (error) onError(error.message); else Alert.alert("Profile saved", "Your display name and school have been updated.");
    setBusy(false);
  }
  async function savePassword() {
    if (password.length < 8) { Alert.alert("Choose a stronger password", "Use at least 8 characters."); return; }
    if (!currentPassword) { Alert.alert("Verify your current password", "Enter your current password to confirm this change."); return; }
    setBusy(true);
    const { error: verifyError } = await client.auth.signInWithPassword({ email: session.user.email!, password: currentPassword });
    if (verifyError) {
      onError("Current password did not match.");
      setBusy(false);
      return;
    }
    const { error } = await client.auth.updateUser({ password });
    if (error) onError(error.message);
    else { setPassword(""); setCurrentPassword(""); Alert.alert("Password updated", "Your new password is ready to use."); }
    setBusy(false);
  }
  async function pickAvatar() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { Alert.alert("Photo access", "Allow photo access to choose a profile picture."); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (result.canceled) return;
    setBusy(true);
    try {
      const asset = result.assets[0];
      const response = await fetch(asset.uri);
      const file = await response.blob();
      const path = `${profile.id}/${Date.now()}`;
      const { error: uploadError } = await client.storage.from("avatars").upload(path, file, { contentType: asset.mimeType ?? "image/jpeg" });
      if (uploadError) throw uploadError;
      const { data } = client.storage.from("avatars").getPublicUrl(path);
      const { error: profileError } = await client.from("profiles").update({ avatar_url: data.publicUrl }).eq("id", profile.id);
      if (profileError) throw profileError;
      setAvatarUrl(data.publicUrl);
    } catch (reason) { onError(reason instanceof Error ? reason.message : "Could not upload this profile photo."); }
    setBusy(false);
  }
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>YOUR ACCOUNT, YOUR CHOICES</Text><Text style={styles.pageTitle}>Profile & settings</Text>
    <View style={styles.card}><Pressable style={styles.profileAvatar} onPress={() => void pickAvatar()}>{avatarUrl ? <Image source={{ uri: avatarUrl }} style={styles.profilePhoto} /> : <Text style={styles.profileInitial}>{name.trim().slice(0, 1).toUpperCase()}</Text>}</Pressable><Pressable onPress={() => void pickAvatar()}><Text style={styles.linkText}>Change profile photo</Text></Pressable><Text style={[styles.sectionTitle, styles.nameHeading]} translate={false}>{name}</Text><Text style={styles.smallMuted}>{roleLabel(profile.role)}</Text><Text style={[styles.label, styles.fieldGap]}>DISPLAY NAME</Text><TextInput style={styles.input} value={name} onChangeText={setName} maxLength={70} /><Text style={styles.label}>EMAIL ADDRESS</Text><TextInput style={[styles.input, styles.readOnly]} value={session.user.email ?? ""} editable={false} /><Text style={styles.label}>SCHOOL OR COMMUNITY</Text><TextInput style={styles.input} value={school} onChangeText={setSchool} maxLength={100} placeholder="Optional" placeholderTextColor={colors.muted} /><Pressable style={styles.primary} onPress={() => void saveProfile()} disabled={busy}><Text style={styles.primaryText}>Save profile</Text></Pressable></View>
    <View style={styles.card}><Text style={styles.sectionTitle}>Account security</Text><Text style={styles.smallMuted}>Confirm your current password before changing it.</Text><View style={styles.passwordLabel}><Text style={styles.label}>Current password</Text><Pressable onPress={() => setShowCurrentPassword(!showCurrentPassword)}><Text style={styles.showPassword}>{showCurrentPassword ? "Hide" : "Show"}</Text></Pressable></View><TextInput style={styles.input} value={currentPassword} onChangeText={setCurrentPassword} placeholder="Current password" placeholderTextColor={colors.muted} secureTextEntry={!showCurrentPassword} autoComplete="current-password" /><View style={styles.passwordLabel}><Text style={styles.label}>New password</Text><Pressable onPress={() => setShowNewPassword(!showNewPassword)}><Text style={styles.showPassword}>{showNewPassword ? "Hide" : "Show"}</Text></Pressable></View><TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="New password (8+ characters)" placeholderTextColor={colors.muted} secureTextEntry={!showNewPassword} autoComplete="new-password" /><Pressable style={styles.softButton} onPress={() => void savePassword()} disabled={busy}><Text style={styles.softButtonText}>Update password</Text></Pressable></View>
    <View style={styles.card}><Text style={styles.sectionTitle}>Need professional support?</Text><Text style={styles.bodyText}>Reach a verified psychologist through the GWIZA community, or ask a trusted adult to help you find support.</Text></View>
    <Pressable style={styles.signOutButton} onPress={onSignOut}><Text style={styles.signOutText}>Sign out</Text></Pressable>
  </ScrollView>;
}

type Palette = { background: string; surface: string; surfaceAlt: string; ink: string; muted: string; muted2: string; line: string; green: string; greenDark: string; greenSoft: string; blue: string; blueDark: string; blueSoft: string; danger: string };
const day: Palette = { background: "#f4f8fa", surface: "#ffffff", surfaceAlt: "#f0f6f8", ink: "#183545", muted: "#6f8490", muted2: "#9aabb4", line: "#e1eaee", green: "#3a9864", greenDark: "#28774e", greenSoft: "#e5f3e9", blue: "#2c81a6", blueDark: "#1d688b", blueSoft: "#e6f1f7", danger: "#a64037" };
const night: Palette = { background: "#000000", surface: "#000000", surfaceAlt: "#080d11", ink: "#e4eef2", muted: "#9aafb8", muted2: "#718892", line: "#202b31", green: "#62c587", greenDark: "#49a96e", greenSoft: "#14271a", blue: "#7fb9d7", blueDark: "#5599bb", blueSoft: "#10232d", danger: "#f2a89d" };
const colorsMuted = "#a0aaa3";
const makeStyles = (c: Palette) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.background }, center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: c.background },
  topBar: { height: 56, flexDirection: "row", alignItems: "center", paddingHorizontal: 15, backgroundColor: c.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line, elevation: 2 },
  brandIcon: { width: 31, height: 31, alignItems: "center", justifyContent: "center", borderRadius: 10, overflow: "hidden" }, brandIconImage: { width: 31, height: 31 },
  topTitle: { marginLeft: 9, justifyContent: "center" }, brand: { color: c.ink, fontSize: 13, fontWeight: "800", letterSpacing: 1 }, topSubtitle: { marginTop: 1, color: c.blue, fontSize: 9 },
  languageButton: { minHeight: 34, marginRight: 7, borderWidth: 1, borderColor: c.line, borderRadius: 9, paddingHorizontal: 9, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceAlt },
  languageButtonText: { color: c.blueDark, fontSize: 9, fontWeight: "700" },
  themeButton: { width: 35, height: 35, marginLeft: "auto", alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: c.surfaceAlt }, themeGlyph: { color: c.ink, fontSize: 18 },
  screen: { position: "relative", flex: 1, backgroundColor: "transparent" },
  backgroundArt: { position: "absolute", zIndex: 0, top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden", opacity: .56 },
  backgroundOrbBlue: { position: "absolute", top: -105, right: -68, width: 270, height: 270, borderWidth: 1.5, borderColor: c.blue, borderRadius: 140 },
  backgroundOrbGreen: { position: "absolute", top: -66, right: -28, width: 192, height: 192, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.green, borderRadius: 100 },
  backgroundOrbBottom: { position: "absolute", bottom: -132, left: -120, width: 300, height: 300, borderWidth: 1.5, borderColor: c.green, borderRadius: 155 },
  backgroundMeshOne: { position: "absolute", top: "27%", right: -122, width: 330, height: 190, borderWidth: 1.5, borderColor: c.blue, borderRadius: 100, transform: [{ rotate: "-26deg" }] },
  backgroundMeshTwo: { position: "absolute", top: "31%", right: -103, width: 300, height: 150, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.green, borderRadius: 80, transform: [{ rotate: "-26deg" }] },
  backgroundLineOne: { position: "absolute", top: "37%", right: -80, width: 360, height: 1.5, backgroundColor: c.blue, transform: [{ rotate: "-27deg" }] },
  backgroundLineTwo: { position: "absolute", top: "41%", right: -95, width: 360, height: 1.5, backgroundColor: c.green, transform: [{ rotate: "-27deg" }] },
  bottomBar: { height: 59, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line, backgroundColor: c.surface, elevation: 8 },
  bottomTabs: { flexDirection: "row", alignItems: "center", justifyContent: "space-around", minWidth: "100%", paddingHorizontal: 3, paddingBottom: 3 },
  tab: { width: 68, alignItems: "center", justifyContent: "center", gap: 2 }, tabIcon: { width: 31, height: 27, alignItems: "center", justifyContent: "center", borderRadius: 8 }, tabIconHome: { backgroundColor: c.greenSoft }, tabIconChat: { backgroundColor: c.blueSoft }, tabIconCheckin: { backgroundColor: c.background === "#000000" ? "#30211c" : "#fff0e8" }, tabIconAppointments: { backgroundColor: c.background === "#000000" ? "#292219" : "#fff5df" }, tabIconJournal: { backgroundColor: c.background === "#000000" ? "#281f30" : "#f4edff" }, tabIconProfile: { backgroundColor: c.surfaceAlt }, tabGlyph: { color: c.muted, fontSize: 20, lineHeight: 24 }, tabLabel: { color: c.muted, fontSize: 9 }, tabActive: { color: c.blue, fontWeight: "700" },
  authWrap: { position: "relative", flex: 1, overflow: "hidden", backgroundColor: c.background }, authBackgroundArt: { position: "absolute", zIndex: 0, top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden", opacity: .56 }, authScroll: { flexGrow: 1, zIndex: 1, justifyContent: "center", paddingHorizontal: 22, paddingVertical: 24 },
  authLogo: { width: 42, height: 42, alignItems: "center", justifyContent: "center", marginBottom: 17, borderRadius: 14, overflow: "hidden" }, authLogoImage: { width: 42, height: 42 },
  authEyebrow: { color: c.greenDark, fontSize: 9, fontWeight: "800", letterSpacing: 1.5 }, authTitle: { marginTop: 14, color: c.ink, fontSize: 32, lineHeight: 38, fontWeight: "600", letterSpacing: -1.3 },
  greenText: { color: c.green, fontWeight: "700" }, authIntro: { maxWidth: 350, marginTop: 8, marginBottom: 20, color: c.muted, fontSize: 12, lineHeight: 19 },
  authCard: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface }, authTabs: { flexDirection: "row", padding: 3, marginBottom: 12, borderRadius: 8, backgroundColor: c.surfaceAlt },
  authTab: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 33, borderRadius: 6 }, authTabActive: { backgroundColor: c.surface }, authTabText: { color: c.ink, fontSize: 10, fontWeight: "600" },
  field: { marginBottom: 11 }, label: { marginBottom: 6, color: c.ink, fontSize: 10, fontWeight: "700" }, input: { minHeight: 43, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 7, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, color: c.ink, fontSize: 12 },
  passwordLabel: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, showPassword: { marginBottom: 6, color: c.greenDark, fontSize: 10, fontWeight: "600" },
  roleRow: { gap: 6, paddingBottom: 11 }, roleChip: { paddingHorizontal: 9, paddingVertical: 7, borderRadius: 20, borderWidth: 1 }, roleToneStudent: { borderColor: c.background === "#000000" ? "#284a35" : "#b9ddc4", backgroundColor: c.greenSoft }, roleToneSchool: { borderColor: c.background === "#000000" ? "#29455a" : "#c2dcec", backgroundColor: c.blueSoft }, roleToneProfessional: { borderColor: c.background === "#000000" ? "#4b3b58" : "#ded0eb", backgroundColor: c.background === "#000000" ? "#211a28" : "#f4eff9" }, roleSelected: { borderColor: c.green, borderWidth: 2 }, roleText: { color: c.muted, fontSize: 9 }, roleTextActive: { color: c.greenDark, fontWeight: "700" },
  schoolComboControl: { minHeight: 43, flexDirection: "row", alignItems: "center", borderRadius: 7, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface }, schoolComboInput: { flex: 1, height: 42, paddingHorizontal: 11, color: c.ink, fontSize: 12 }, schoolComboToggle: { width: 38, height: 41, alignItems: "center", justifyContent: "center" }, schoolComboChevron: { color: c.blueDark, fontSize: 19, lineHeight: 22 },
  schoolPicker: { maxHeight: 180, marginTop: 4, marginBottom: 8, padding: 5, borderWidth: 1, borderColor: c.line, borderRadius: 7, backgroundColor: c.surface }, schoolChoice: { minHeight: 38, justifyContent: "center", marginBottom: 4, paddingHorizontal: 8, borderWidth: 1, borderColor: c.line, borderRadius: 6, backgroundColor: c.surface }, schoolChoiceMeta: { marginTop: 2, color: c.muted2, fontSize: 8 }, schoolPickerEmpty: { padding: 10, color: c.muted, fontSize: 10 },
  primary: { minHeight: 42, alignItems: "center", justifyContent: "center", marginTop: 7, paddingHorizontal: 12, borderRadius: 7, backgroundColor: c.blue }, primaryText: { color: "#fff", fontSize: 11, fontWeight: "700" }, disabled: { opacity: .6 },
  safetyText: { marginTop: 15, color: c.muted2, fontSize: 9, lineHeight: 15 }, errorBanner: { paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.surfaceAlt }, errorText: { color: c.danger, fontSize: 10, lineHeight: 15 },
  page: { flex: 1, backgroundColor: "transparent" }, pageContent: { padding: 13, paddingBottom: 20 }, sectionHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  homePageContent: { paddingBottom: 28 }, homeIntro: { marginBottom: 11 },
  homeHero: { position: "relative", overflow: "hidden", marginTop: 3, padding: 12, borderRadius: 10, backgroundColor: c.blueDark },
  homeHeroLineOne: { position: "absolute", top: 27, right: -60, width: 250, height: 1, backgroundColor: "rgba(255,255,255,0.2)", transform: [{ rotate: "-24deg" }] },
  homeHeroLineTwo: { position: "absolute", top: 43, right: -76, width: 255, height: 1, backgroundColor: "rgba(255,255,255,0.13)", transform: [{ rotate: "-24deg" }] },
  homeHeroKicker: { color: "#d8edf6", fontSize: 8, fontWeight: "800", letterSpacing: 1 },
  homeHeroTitle: { maxWidth: 340, marginTop: 6, color: "#fff", fontSize: 17, lineHeight: 21, fontWeight: "700", letterSpacing: -.35 },
  homeHeroCopy: { maxWidth: 350, marginTop: 4, color: "#e4f0f5", fontSize: 9, lineHeight: 14 },
  homeHeroButton: { alignSelf: "flex-start", minHeight: 31, justifyContent: "center", marginTop: 8, paddingHorizontal: 10, borderRadius: 6, backgroundColor: "#fff" },
  homeHeroButtonText: { color: c.blueDark, fontSize: 10, fontWeight: "700" },
  homeHeroOrb: { position: "absolute", right: -37, bottom: -53, width: 142, height: 142, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.22)", borderRadius: 72, backgroundColor: "rgba(255,255,255,0.07)" },
  homeHeroHeart: { color: "rgba(255,255,255,0.44)", fontSize: 64 },
  homeSupportCallout: { minHeight: 65, flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, borderWidth: 1, borderColor: c.greenSoft, backgroundColor: c.surface },
  homeSupportIcon: { width: 34, height: 34, overflow: "hidden", borderRadius: 10, backgroundColor: c.blueSoft, color: c.blueDark, textAlign: "center", textAlignVertical: "center", fontSize: 18, fontWeight: "700" },
  homeSupportCopy: { flex: 1, gap: 3 }, homeSupportTitle: { color: c.ink, fontSize: 10, fontWeight: "700" }, homeSupportCaption: { color: c.muted, fontSize: 9 },
  homeStats: { gap: 6, marginTop: 9 }, homeStatCard: { minHeight: 66, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface },
  adminTabsMobile: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 9, marginBottom: 3, padding: 4, borderWidth: 1, borderColor: c.line, borderRadius: 9, backgroundColor: c.surface },
  adminTabMobile: { flexGrow: 1, flexBasis: "40%", minHeight: 35, alignItems: "center", justifyContent: "center", paddingHorizontal: 7, borderRadius: 6 },
  adminTabMobileActive: { backgroundColor: c.blue },
  adminTabMobileText: { color: c.muted, fontSize: 9, fontWeight: "700" },
  adminTabMobileTextActive: { color: "#fff" },
  adminMemberRole: { color: c.muted2, fontSize: 8 },
  homeStatIcon: { width: 34, height: 34, overflow: "hidden", borderRadius: 10, backgroundColor: c.greenSoft, color: c.greenDark, textAlign: "center", textAlignVertical: "center", fontSize: 19, fontWeight: "700" }, homeJournalIcon: { color: c.blueDark, backgroundColor: c.blueSoft }, homeStreakIcon: { color: "#d39448", backgroundColor: "#fbf1e4" },
  homeStatCopy: { flex: 1, gap: 2 }, homeStatLabel: { color: c.muted, fontSize: 8, fontWeight: "800", letterSpacing: .55 }, homeStatValue: { color: c.ink, fontSize: 19, lineHeight: 22, fontWeight: "700" }, homeStatCaption: { color: c.muted2, fontSize: 9 },
  homeProfessionalList: { gap: 8, paddingTop: 5, paddingBottom: 2 }, homeProfessionalCard: { width: 126, minHeight: 132, alignItems: "center", gap: 4, padding: 9, borderRadius: 9, borderWidth: 1, borderColor: c.line, backgroundColor: c.surfaceAlt },
  homeProfessionalAvatarWrap: { position: "relative", width: 50, height: 50 },
  homeProfessionalAvatar: { width: 50, height: 50, alignItems: "center", justifyContent: "center", overflow: "hidden", borderWidth: 2, borderColor: c.surface, borderRadius: 25, backgroundColor: c.greenSoft },
  homeProfessionalPhoto: { width: 50, height: 50, borderRadius: 25 }, personPhoto: { width: 34, height: 34, borderRadius: 17 },
  homeProfessionalDot: { position: "absolute", right: -1, bottom: -1, width: 12, height: 12, borderWidth: 2, borderColor: c.surface, borderRadius: 6, backgroundColor: "#39b876" },
  homeProfessionalName: { maxWidth: "100%", color: c.ink, fontSize: 10, fontWeight: "700" },
  homeProfessionalRole: { maxWidth: "100%", color: c.muted, fontSize: 8 }, homeProfessionalStatus: { marginTop: 2, color: c.muted2, fontSize: 8 },
  homeProfessionalStatusOnline: { color: c.greenDark, fontWeight: "700" },
  homeSectionHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  homeChart: { height: 132, flexDirection: "row", alignItems: "flex-end", gap: 6, marginTop: 14, paddingTop: 4 },
  homeChartDay: { flex: 1, height: "100%", alignItems: "center", justifyContent: "flex-end" }, homeChartScore: { height: 14, color: c.muted, fontSize: 8, fontWeight: "600" },
  homeChartTrack: { width: "72%", height: 89, justifyContent: "flex-end", overflow: "hidden", borderBottomWidth: 1, borderBottomColor: c.line, borderRadius: 5, backgroundColor: c.surfaceAlt },
  homeChartBar: { width: "100%", borderTopLeftRadius: 5, borderTopRightRadius: 5, backgroundColor: c.blue }, homeChartLabel: { marginTop: 5, color: c.muted, fontSize: 8 }, homeChartFoot: { marginTop: 7, color: c.muted2, fontSize: 8, lineHeight: 13 },
  homeChartEmpty: { alignItems: "center", gap: 7, paddingVertical: 17 }, homeEmptyGlyph: { color: c.green, fontSize: 24 },
  homeActionList: { marginTop: 8 }, homeActionRow: { minHeight: 53, flexDirection: "row", alignItems: "center", gap: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  homeActionGlyph: { width: 30, height: 30, overflow: "hidden", borderRadius: 8, backgroundColor: c.greenSoft, color: c.greenDark, textAlign: "center", textAlignVertical: "center", fontSize: 17 },
  homeChatGlyph: { color: "#7486a1", backgroundColor: c.surfaceAlt }, homeActionCopy: { flex: 1, gap: 2 }, homeActionTitle: { color: c.ink, fontSize: 10, fontWeight: "700" }, homeActionArrow: { color: c.muted2, fontSize: 23 }, homeDataError: { marginTop: 8, color: c.danger, fontSize: 10, lineHeight: 15 },
  eyebrow: { color: c.blueDark, fontSize: 9, fontWeight: "800", letterSpacing: 1.1 }, pageTitle: { marginTop: 6, color: c.ink, fontSize: 28, fontWeight: "700", letterSpacing: -.8 }, sectionTitle: { color: c.ink, fontSize: 15, fontWeight: "700" }, bodyText: { marginTop: 5, marginBottom: 10, color: c.muted, fontSize: 12, lineHeight: 18 },
  smallMuted: { color: c.muted, fontSize: 10 }, sectionLabel: { marginTop: 12, marginBottom: 7, color: c.muted, fontSize: 9, fontWeight: "800", letterSpacing: .9 }, smallAction: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 7, backgroundColor: c.blueSoft }, smallActionText: { color: c.blueDark, fontSize: 11, fontWeight: "700" },
  refreshLine: { alignSelf: "flex-start", marginBottom: 9, paddingVertical: 3 }, chatRowWrap: { flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, chatRowInside: { flex: 1, borderBottomWidth: 0 }, chatRowMore: { width: 35, height: 45, alignItems: "center", justifyContent: "center" }, chatRow: { flexDirection: "row", alignItems: "center", minHeight: 55, paddingHorizontal: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line },
  chatAvatar: { width: 35, height: 35, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: c.blueSoft }, anonAvatar: { backgroundColor: c.surfaceAlt }, chatAvatarText: { color: c.blueDark, fontSize: 13, fontWeight: "700" },
  chatRowText: { flex: 1, marginLeft: 10, gap: 4 }, chatName: { color: c.ink, fontSize: 12, fontWeight: "600" }, rowArrow: { marginHorizontal: 6, color: c.muted2, fontSize: 23 },
  personAvatarWrap: { position: "relative" }, personAvatar: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 17, backgroundColor: c.surfaceAlt }, onlineDot: { position: "absolute", right: -1, bottom: -1, width: 11, height: 11, borderWidth: 2, borderColor: c.surface, borderRadius: 6, backgroundColor: "#51b975" }, peopleLabel: { marginTop: 19 }, emptyHint: { padding: 16, color: c.muted, fontSize: 10, lineHeight: 16, textAlign: "center" },
  mobileChat: { flex: 1, backgroundColor: "transparent" }, chatTop: { minHeight: 55, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line, backgroundColor: c.surface },
  backButton: { width: 37, height: 37, alignItems: "center", justifyContent: "center" }, backText: { color: c.greenDark, fontSize: 30, lineHeight: 32 }, chatTopText: { gap: 3 }, anonBanner: { paddingHorizontal: 12, paddingVertical: 9, color: c.greenDark, backgroundColor: c.greenSoft, fontSize: 9 },
  chatScroll: { flex: 1 }, chatContent: { flexGrow: 1, justifyContent: "flex-end", gap: 9, padding: 12 },
  chatEmptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 26 },
  chatEmptyTitle: { color: c.muted, fontSize: 10, fontWeight: "600" },
  messageRow: { maxWidth: "91%", marginBottom: 5 }, messageRowMine: { alignSelf: "flex-end", alignItems: "flex-end" }, messageRowOther: { alignSelf: "flex-start", alignItems: "flex-start" },
  messageBubble: { maxWidth: "100%", paddingHorizontal: 11, paddingVertical: 9, borderRadius: 13 }, myBubble: { alignSelf: "flex-end", borderBottomRightRadius: 4, backgroundColor: c.green }, theirBubble: { alignSelf: "flex-start", borderBottomLeftRadius: 4, backgroundColor: c.surfaceAlt },
  messageText: { color: c.ink, fontSize: 11, lineHeight: 17 }, myMessageText: { color: "#fff" }, messageAlias: { marginBottom: 4, color: c.greenDark, fontSize: 8, fontWeight: "700" }, forwardedText: { marginBottom: 4, color: c.muted, fontSize: 8, fontStyle: "italic" }, replyQuote: { marginBottom: 5, paddingLeft: 6, borderLeftWidth: 2, borderLeftColor: c.blue, color: c.muted, fontSize: 9 },
  messageEdited: { marginTop: 3, color: c.muted2, fontSize: 7, fontStyle: "italic" }, messageMeta: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 5, marginTop: 4 }, messageTime: { color: c.muted2, fontSize: 7 }, readTicks: { color: c.muted2, fontSize: 9, fontWeight: "700" }, readTicksActive: { color: "#168de0" }, messageMore: { color: c.muted2, fontSize: 15, lineHeight: 15 },
  reactionRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 6 }, reactionChip: { flexDirection: "row", alignItems: "center", gap: 3, minHeight: 23, paddingHorizontal: 6, borderRadius: 12, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface }, reactionChipActive: { borderColor: c.green, backgroundColor: c.greenSoft }, reactionEmoji: { fontSize: 12 }, reactionCount: { color: c.muted, fontSize: 8 },
  messageActions: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 5, padding: 5, borderWidth: 1, borderColor: c.line, borderRadius: 8, backgroundColor: c.surface }, messageAction: { paddingHorizontal: 7, paddingVertical: 6, borderRadius: 5, backgroundColor: c.surfaceAlt }, messageActionText: { color: c.ink, fontSize: 8, fontWeight: "600" }, messageActionDanger: { color: c.danger, fontSize: 8, fontWeight: "700" },
  reactionPicker: { maxHeight: 40, marginTop: 4 }, reactionPickerContent: { alignItems: "center", gap: 5, paddingHorizontal: 4 }, emojiButton: { width: 32, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 7, backgroundColor: c.surface }, emojiText: { fontSize: 19 },
  replyingBanner: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.greenSoft }, replyingText: { flex: 1, color: c.greenDark, fontSize: 9 }, cancelReply: { paddingHorizontal: 8, color: c.muted, fontSize: 18 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 7, padding: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line, backgroundColor: c.surface },
  composerInput: { flex: 1, maxHeight: 100, minHeight: 39, paddingHorizontal: 11, paddingVertical: 10, borderRadius: 20, backgroundColor: c.surfaceAlt, color: c.ink, fontSize: 11 }, composerEmojiButton: { width: 34, height: 37, alignItems: "center", justifyContent: "center" }, composerEmojiText: { color: c.greenDark, fontSize: 22 }, composerEmojiPicker: { maxHeight: 42, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line, backgroundColor: c.surfaceAlt },
  editMessageInput: { minHeight: 95, marginTop: 12, textAlignVertical: "top" }, sendButton: { width: 37, height: 37, alignItems: "center", justifyContent: "center", borderRadius: 18, backgroundColor: c.blue }, sendText: { color: "#fff", fontSize: 20, fontWeight: "700" },
  card: { marginTop: 10, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, shadowColor: c.blueDark, shadowOpacity: .05, shadowRadius: 8, elevation: 1 },   moods: { flexDirection: "row", gap: 5, marginTop: 12, marginBottom: 9 },   moodOption: { flex: 1, minHeight: 68, alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 9, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface },
  moodToneOne: { borderColor: "rgba(225, 102, 102, 0.38)", backgroundColor: "rgba(225, 102, 102, 0.12)" },
  moodToneTwo: { borderColor: "rgba(225, 164, 64, 0.4)", backgroundColor: "rgba(225, 164, 64, 0.13)" },
  moodToneThree: { borderColor: "rgba(82, 147, 195, 0.4)", backgroundColor: "rgba(82, 147, 195, 0.13)" },
  moodToneFour: { borderColor: "rgba(76, 169, 110, 0.4)", backgroundColor: "rgba(76, 169, 110, 0.13)" },
  moodToneFive: { borderColor: "rgba(158, 111, 202, 0.4)", backgroundColor: "rgba(158, 111, 202, 0.13)" },
  moodSelected: { borderColor: c.green, backgroundColor: c.greenSoft }, moodFace: { fontSize: 24 }, moodLabel: { color: c.muted, fontSize: 10, fontWeight: "600" },
  moodHint: { marginTop: 3, color: c.greenDark, fontSize: 10, lineHeight: 15 }, supportChips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }, supportChip: { minHeight: 32, alignItems: "center", justifyContent: "center", paddingHorizontal: 9, borderRadius: 16, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface }, supportChipActive: { borderColor: c.green, backgroundColor: c.greenSoft }, supportChipText: { color: c.muted, fontSize: 10 },
  nextStep: { marginTop: 10, padding: 10, borderRadius: 8, backgroundColor: c.greenSoft }, draftStatus: { marginTop: 8, color: c.muted2, fontSize: 9, lineHeight: 14 },
  noteCaption: { marginTop: 11 }, noteInput: { minHeight: 72, textAlignVertical: "top" }, successText: { marginTop: 8, color: c.greenDark, fontSize: 11, lineHeight: 16 }, historyRow: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, historyMood: { marginLeft: "auto", color: c.ink, fontSize: 10 },
  journalHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, linkText: { color: c.greenDark, fontSize: 10, fontWeight: "700" }, promptCard: { marginTop: 9, marginBottom: 10, padding: 10, borderRadius: 8, backgroundColor: c.greenSoft }, promptLabel: { color: c.greenDark, fontSize: 9, fontWeight: "700" }, promptText: { marginTop: 6, marginBottom: 6, color: c.ink, fontSize: 11, lineHeight: 17 },
  journalPaths: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 11 }, journalPath: { minHeight: 32, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, borderRadius: 16, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface }, journalPathActive: { borderColor: c.green, backgroundColor: c.greenSoft }, journalPathText: { color: c.muted, fontSize: 9, fontWeight: "600" },
  journalInput: { minHeight: 130, marginTop: 8, textAlignVertical: "top" }, privateText: { marginTop: 9, color: c.muted, fontSize: 10 }, wordCount: { marginTop: 5, color: c.muted2, fontSize: 9 }, entryRow: { flexDirection: "row", alignItems: "center", minHeight: 60, paddingHorizontal: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, entryDate: { marginTop: 4, color: c.muted2, fontSize: 9 },
  profileAvatar: { width: 53, height: 53, alignItems: "center", justifyContent: "center", overflow: "hidden", marginBottom: 9, borderRadius: 27, backgroundColor: c.greenSoft }, profilePhoto: { width: 53, height: 53 }, profileInitial: { color: c.greenDark, fontSize: 20, fontWeight: "700" }, nameHeading: { marginTop: 8 }, fieldGap: { marginTop: 15 }, readOnly: { color: c.muted }, softButton: { minHeight: 38, alignItems: "center", justifyContent: "center", marginTop: 9, borderRadius: 7, borderWidth: 1, borderColor: c.line }, softButtonText: { color: c.ink, fontSize: 10, fontWeight: "600" }, signOutButton: { minHeight: 40, alignItems: "center", justifyContent: "center", marginTop: 13, borderRadius: 8, borderWidth: 1, borderColor: c.line }, signOutText: { color: c.danger, fontSize: 10, fontWeight: "700" },
  modalBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 18, backgroundColor: "rgba(0,0,0,0.42)" }, modalCard: { width: "100%", maxHeight: "85%", padding: 16, borderRadius: 13, backgroundColor: c.surface }, memberList: { maxHeight: 220, marginTop: 4 }, memberOption: { flexDirection: "row", alignItems: "center", gap: 9, minHeight: 39, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, memberCheck: { width: 17, height: 17, borderWidth: 1, borderColor: c.line, borderRadius: 4, color: c.green, textAlign: "center", fontSize: 12 }, memberCheckOn: { borderColor: c.green, backgroundColor: c.greenSoft }, modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: 9, marginTop: 13 }, dangerButton: { minHeight: 40, alignItems: "center", justifyContent: "center", marginTop: 8, paddingHorizontal: 12, borderRadius: 7, backgroundColor: c.danger }, dangerButtonText: { color: "#fff", fontSize: 10, fontWeight: "700" },
  mobileBarRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12 }, mobileBarLabel: { width: 65, color: c.muted, fontSize: 9 }, mobileBarTrack: { flex: 1, height: 9, overflow: "hidden", borderRadius: 7, backgroundColor: c.surfaceAlt }, mobileBarFill: { height: "100%", borderRadius: 7 }, mobileBarValue: { width: 24, color: c.ink, fontSize: 9, textAlign: "right" },
  memberRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 47, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, memberCopy: { flex: 1, gap: 4 }, deleteStudentButton: { minHeight: 30, justifyContent: "center", paddingHorizontal: 9, borderRadius: 6, backgroundColor: c.danger }, primaryCompact: { minHeight: 31, justifyContent: "center", paddingHorizontal: 10, borderRadius: 6, backgroundColor: c.blue }, mobileRequestCard: { gap: 7, marginTop: 9, padding: 10, borderWidth: 1, borderColor: c.line, borderRadius: 8 }, mobileActionRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5 }, paymentValue: { color: c.ink, fontSize: 10, fontWeight: "700" },
  dailyReflectionHeading: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 18, paddingTop: 13, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  reflectionProgress: { minWidth: 40, paddingHorizontal: 7, paddingVertical: 6, overflow: "hidden", borderRadius: 7, backgroundColor: c.blueSoft, color: c.blueDark, fontSize: 9, fontWeight: "800", textAlign: "center" },
  mobileReflectionQuestion: { gap: 7, marginTop: 11, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line },
  reflectionPrivacy: { marginBottom: 12, padding: 9, borderRadius: 7, backgroundColor: c.greenSoft },
  reflectionChoices: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  reflectionChoice: { flexGrow: 1, flexBasis: "47%", minHeight: 46, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, borderWidth: 1, borderColor: c.line, borderRadius: 8 },
  reflectionToneOne: { borderColor: c.background === "#000000" ? "#573239" : "#e8bbb5", backgroundColor: c.background === "#000000" ? "#291c20" : "#ffe6e4" },
  reflectionToneTwo: { borderColor: c.background === "#000000" ? "#574a2f" : "#e3c66f", backgroundColor: c.background === "#000000" ? "#282215" : "#fff0c4" },
  reflectionToneThree: { borderColor: c.background === "#000000" ? "#304d60" : "#aacfe5", backgroundColor: c.background === "#000000" ? "#19252e" : "#deefff" },
  reflectionToneFour: { borderColor: c.background === "#000000" ? "#31553e" : "#a8d4b4", backgroundColor: c.background === "#000000" ? "#19271d" : "#def5e5" },
  reflectionChoiceSelected: { borderWidth: 2, borderColor: c.blue, backgroundColor: c.blueSoft },
  reflectionChoiceText: { color: c.ink, fontSize: 10, fontWeight: "600", lineHeight: 14, textAlign: "center" },
});
