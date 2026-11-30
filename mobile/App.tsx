import "react-native-url-polyfill/auto";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, Alert, Animated, BackHandler, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View, type ScrollViewInstance,
} from "react-native";
import Constants from "expo-constants";
import * as ImagePicker from "expo-image-picker";
import * as SecureStore from "expo-secure-store";
import { StatusBar as ExpoStatusBar } from "expo-status-bar";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

type Role = "student" | "teacher" | "parent" | "other" | "psychologist";
type Profile = { id: string; display_name: string; role: Role | "admin"; school: string | null; avatar_url: string | null };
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
type Screen = "home" | "messages" | "checkin" | "journal" | "profile";
type Mood = { score: number; face: string; label: string };

const config = Constants.expoConfig?.extra as { supabaseUrl?: string; supabaseAnonKey?: string } | undefined;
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
const roleOptions: { value: Role; label: string }[] = [
  { value: "student", label: "Student" }, { value: "teacher", label: "Teacher" },
  { value: "parent", label: "Parent / guardian" }, { value: "other", label: "Other" },
  { value: "psychologist", label: "Psychologist (invitation required)" },
];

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
    void backend.from("profiles").select("id,display_name,role,school,avatar_url").eq("id", session.user.id).single()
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

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <ExpoStatusBar style={dark ? "light" : "dark"} />
        {authLoading || (session && !profile) ? (
          <View style={styles.center}><ActivityIndicator color={colors.green} /><Text style={styles.smallMuted}>Getting your space ready…</Text></View>
        ) : !session || !profile ? (
          <AuthScreen colors={colors} styles={styles} error={error} onError={setError} onSignedIn={setSession} />
        ) : (
          <>
            {!chatOpen && <View style={styles.topBar}>
              <View style={styles.brandIcon}><Image source={require("./assets/gwiza-logo.png")} style={styles.brandIconImage} resizeMode="contain" /></View>
              <Pressable style={styles.topTitle} onPress={() => { setChatOpen(false); setScreen("home"); }} accessibilityRole="button" accessibilityLabel="Return to home">
                <Text style={styles.brand}>GWIZA APP</Text><Text style={styles.topSubtitle}>A space to share</Text>
              </Pressable>
              <Pressable style={styles.themeButton} onPress={toggleTheme}><Text style={styles.themeGlyph}>{dark ? "☀" : "☾"}</Text></Pressable>
            </View>}
            {error ? <Pressable style={styles.errorBanner} onPress={() => setError("")}><Text style={styles.errorText}>{error}  ×</Text></Pressable> : null}
            <View style={styles.screen}>
              <Animated.View style={{ flex: 1, opacity: screenOpacity, transform: [{ translateY: screenOffset }] }}>
                {screen === "home" && <MobileHomeDashboard backend={backend!} profile={profile} styles={styles} onlineIds={onlineIds} onNavigate={setScreen} onOpenProfessional={(person) => { setPendingProfessionalId(person.id); setScreen("messages"); }} />}
                {screen === "messages" && <MobileMessages backend={backend!} profile={profile} styles={styles} colors={colors} homeVersion={homeVersion} onlineIds={onlineIds} pendingProfessionalId={pendingProfessionalId} onContactHandled={setPendingProfessionalId} onChatOpenChange={setChatOpen} onError={setError} />}
                {screen === "checkin" && <MobileCheckin backend={backend!} profile={profile} styles={styles} colors={colors} />}
                {screen === "journal" && <MobileJournal backend={backend!} profile={profile} styles={styles} colors={colors} onError={setError} />}
                {screen === "profile" && <MobileProfile backend={backend!} profile={profile} session={session} styles={styles} colors={colors} onSignOut={() => void backend!.auth.signOut()} onError={setError} />}
              </Animated.View>
            </View>
            {!chatOpen && <View style={styles.bottomBar}>
              {([
                ["home", "⌂", "Home"], ["messages", "◌", "Chats"], ["checkin", "♡", "Check-in"],
                ["journal", "▤", "Journal"], ["profile", "◉", "You"],
              ] as const).map(([key, glyph, label]) => (
                <Pressable key={key} style={styles.tab} onPress={() => { setChatOpen(false); setScreen(key); }}>
                  <Text style={[styles.tabGlyph, screen === key && styles.tabActive]}>{glyph}</Text>
                  <Text style={[styles.tabLabel, screen === key && styles.tabActive]}>{label}</Text>
                </Pressable>
              ))}
            </View>}
          </>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function AuthScreen({ colors, styles, error, onError, onSignedIn }: {
  colors: Palette; styles: ReturnType<typeof makeStyles>; error: string;
  onError: (message: string) => void; onSignedIn: (session: Session | null) => void;
}) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [school, setSchool] = useState("");
  const [role, setRole] = useState<Role>("student");
  const [invitation, setInvitation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!backend) { onError("Add Supabase project URL and public anon key to the root .env.local before building."); return; }
    if (mode === "signup" && (role === "student" || role === "teacher") && !school.trim()) {
      onError("Add your school to create a student or teacher account.");
      return;
    }
    onError("");
    setBusy(true);
    try {
      if (mode === "signin") {
        const { data, error: signInError } = await backend.auth.signInWithPassword({ email: email.trim(), password });
        if (signInError) throw signInError;
        onSignedIn(data.session);
      } else {
        if (role === "psychologist" && !invitation.trim()) throw new Error("A psychologist invitation code from the administrator is required.");
        const { data, error: signUpError } = await backend.auth.signUp({
          email: email.trim(), password,
          options: { data: { display_name: name.trim(), school: school.trim() || null, role: role === "psychologist" ? "other" : role } },
        });
        if (signUpError) throw signUpError;
        if (role === "psychologist" && data.session) {
          const { error: codeError } = await backend.rpc("redeem_psychologist_invite", { invite_code: invitation.trim() });
          if (codeError) throw codeError;
        }
        if (data.session) onSignedIn(data.session);
        else Alert.alert("Check your email", "Confirm your account, then sign in to GWIZA.");
      }
    } catch (reason) { onError(reason instanceof Error ? reason.message : "Unable to sign in. Please try again."); }
    finally { setBusy(false); }
  }
  return (
    <KeyboardAvoidingView style={styles.authWrap} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.authScroll} keyboardShouldPersistTaps="handled">
        <View style={styles.authLogo}><Image source={require("./assets/gwiza-logo.png")} style={styles.authLogoImage} resizeMode="contain" /></View>
        <Text style={styles.authEyebrow}>GWIZA APP · PEER SUPPORT</Text>
        <Text style={styles.authTitle}>You don't have to{"\n"}<Text style={styles.greenText}>carry it alone.</Text></Text>
        <Text style={styles.authIntro}>A private, thoughtful place to check in, write things out, and connect.</Text>
        <View style={styles.authCard}>
          <View style={styles.authTabs}>
            <Pressable style={[styles.authTab, mode === "signin" && styles.authTabActive]} onPress={() => setMode("signin")}><Text style={styles.authTabText}>Sign in</Text></Pressable>
            <Pressable style={[styles.authTab, mode === "signup" && styles.authTabActive]} onPress={() => setMode("signup")}><Text style={styles.authTabText}>Create account</Text></Pressable>
          </View>
          {mode === "signup" && <>
            <Field label="Your name" value={name} onChangeText={setName} placeholder="What should we call you?" styles={styles} />
            <Text style={styles.label}>I am a</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.roleRow}>
              {roleOptions.map((option) => <Pressable key={option.value} style={[styles.roleChip, role === option.value && styles.roleSelected]} onPress={() => setRole(option.value)}><Text style={[styles.roleText, role === option.value && styles.roleTextActive]}>{option.label}</Text></Pressable>)}
            </ScrollView>
            {(role === "student" || role === "teacher") && <Field label="School" value={school} onChangeText={setSchool} placeholder="Your school" styles={styles} />}
            {role === "psychologist" && <Field label="Psychologist invitation code" value={invitation} onChangeText={setInvitation} placeholder="Single-use code" styles={styles} />}
          </>}
          <Field label="Email address" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" styles={styles} />
          <View style={styles.passwordLabel}><Text style={styles.label}>Password</Text><Pressable onPress={() => setShowPassword(!showPassword)}><Text style={styles.showPassword}>{showPassword ? "Hide" : "Show"}</Text></Pressable></View>
          <Field label="" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secureTextEntry={!showPassword} styles={styles} />
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <Pressable style={[styles.primary, busy && styles.disabled]} onPress={() => void submit()} disabled={busy}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{mode === "signin" ? "Sign in to your space" : "Create my account"}   →</Text>}
          </Pressable>
        </View>
        <Text style={styles.safetyText}>Peer support, not professional or emergency care. If you feel unsafe, contact a trusted adult or local emergency services.</Text>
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
      <Text style={[styles.bodyText, styles.homeIntro]}>A gentle look at your week. Your check-ins are for you—not a grade.</Text>

      <View style={styles.homeHero}>
        <Text style={styles.homeHeroKicker}>A LITTLE CARE, EVERY DAY</Text>
        <Text style={styles.homeHeroTitle}>{todayMood ? `You checked in as ${todayMood.label.toLowerCase()} today.` : "Make a little room for how today feels."}</Text>
        <Text style={styles.homeHeroCopy}>{todayMood ? "Thanks for taking a moment for yourself. You can revisit your check-in whenever you need." : "A quick, private check-in can help you notice what you need—no pressure to have the perfect words."}</Text>
        <Pressable style={styles.homeHeroButton} onPress={() => onNavigate("checkin")} accessibilityRole="button">
          <Text style={styles.homeHeroButtonText}>{todayMood ? "View today's check-in  →" : "Check in today  →"}</Text>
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
                <View style={styles.homeProfessionalAvatar}>
                  {person.avatar_url ? <Image source={{ uri: person.avatar_url }} style={styles.homeProfessionalPhoto} /> : <Text style={styles.chatAvatarText}>{person.display_name.slice(0, 1).toUpperCase()}</Text>}
                  <View style={[styles.homeProfessionalDot, online && styles.homeProfessionalDotOnline]} />
                </View>
                <Text style={styles.homeProfessionalName} numberOfLines={1}>{person.display_name}</Text>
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
      const [professionalResult, memberResult] = await Promise.all([
        client.from("profiles").select("id,display_name,role,school,avatar_url").eq("role", "psychologist").neq("id", profile.id).order("display_name").limit(32),
        client.from("profiles").select("id,display_name,role,school,avatar_url").neq("role", "psychologist").neq("id", profile.id).order("display_name").limit(80),
      ]);
      if (professionalResult.error) onError(professionalResult.error.message);
      if (memberResult.error) onError(memberResult.error.message);
      setPeople([...(professionalResult.data ?? []), ...(memberResult.data ?? [])] as Profile[]);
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
      <View style={styles.chatTop}><Pressable onPress={() => setActive(null)} style={styles.backButton}><Text style={styles.backText}>‹</Text></Pressable><View style={styles.chatTopText}><Text style={styles.sectionTitle}>{active.kind === "anonymous" ? "The anonymous circle" : active.title ?? "Support chat"}</Text><Text style={styles.smallMuted}>{active.kind === "anonymous" ? "Anonymous · share at your pace" : "A private, supportive space"}</Text></View></View>
      {active.kind === "anonymous" && <Text style={styles.anonBanner}>🔒 Your name is hidden from other circle members.</Text>}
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
        {messages.length === 0 && <Text style={styles.emptyHint}>Start with one small thought, or just listen.</Text>}
        {messages.map((message) => {
          const mine = myMessageIds.has(message.id);
          const quotedMessage = message.reply_to_id ? messages.find((item) => item.id === message.reply_to_id) : null;
          const status = delivery[message.id];
          const mayEdit = mine && Date.now() - new Date(message.created_at).getTime() <= 15 * 60 * 1000;
          return (
            <View key={message.id} style={[styles.messageRow, mine ? styles.messageRowMine : styles.messageRowOther]}>
              <View style={[styles.messageBubble, mine ? styles.myBubble : styles.theirBubble]}>
                <Pressable onPress={() => { setActionMessageId(""); setReactionPickerId(""); setShowEmojiPicker(false); }} onLongPress={() => { setActionMessageId(message.id); setReactionPickerId(""); }} delayLongPress={300}>
                  {active.kind === "anonymous" && !mine && message.sender_alias ? <Text style={styles.messageAlias}>{message.sender_alias}</Text> : null}
                  {message.is_forwarded ? <Text style={styles.forwardedText}>↗ Forwarded</Text> : null}
                  {quotedMessage ? <Text style={styles.replyQuote} numberOfLines={2}>↩ {quotedMessage.body}</Text> : null}
                  <Text style={[styles.messageText, mine && styles.myMessageText]}>{message.body}</Text>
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
      <View style={styles.sectionHeading}><View><Text style={styles.eyebrow}>YOUR SUPPORT SPACE</Text><Text style={styles.pageTitle}>Messages</Text></View><Pressable style={styles.smallAction} onPress={() => setShowGroup(true)}><Text style={styles.smallActionText}>＋ Group</Text></Pressable></View>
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
                setTimeout(() => { suppressChatOpen.current = false; }, 800);
              }}
              delayLongPress={350}
              accessibilityHint={canDelete ? "Long press for conversation actions" : undefined}
            >
              <View style={[styles.chatAvatar, chat.kind === "anonymous" && styles.anonAvatar]}><Text style={styles.chatAvatarText}>{chat.kind === "anonymous" ? "◌" : (chat.title ?? "G").slice(0, 1).toUpperCase()}</Text></View>
              <View style={styles.chatRowText}><Text style={styles.chatName}>{chat.title ?? (chat.kind === "anonymous" ? "The anonymous circle" : "Support chat")}</Text><Text style={styles.smallMuted}>{chat.kind === "anonymous" ? "Share without your name" : chat.kind === "group" ? "Group conversation" : "Private chat"}</Text></View>
              <Text style={styles.rowArrow}>›</Text>
            </Pressable>
            {canDelete && <Pressable style={styles.chatRowMore} onPress={() => setActionChat(chat)} accessibilityRole="button" accessibilityLabel="Conversation actions"><Text style={styles.messageMore}>···</Text></Pressable>}
          </View>
        );
      })}
      {!chats.length && <Text style={styles.emptyHint}>Your anonymous support circle will appear here after the database is set up.</Text>}
      <Text style={[styles.sectionLabel, styles.peopleLabel]}>VERIFIED PSYCHOLOGISTS</Text>
      {people.filter((person) => person.role === "psychologist").map((person) => <Pressable key={person.id} style={styles.chatRow} onPress={() => void openPerson(person)} accessibilityLabel={`${person.display_name}, verified psychologist${onlineIds.has(person.id) ? ", online" : ""}`}><View style={styles.personAvatarWrap}><View style={styles.personAvatar}>{person.avatar_url ? <Image source={{ uri: person.avatar_url }} style={styles.personPhoto} /> : <Text style={styles.chatAvatarText}>{person.display_name.slice(0, 1).toUpperCase()}</Text>}</View>{onlineIds.has(person.id) && <View style={styles.onlineDot} />}</View><View style={styles.chatRowText}><Text style={styles.chatName}>{person.display_name}</Text><Text style={styles.smallMuted}>{person.school || "Verified GWIZA professional"}</Text></View><Text style={styles.rowArrow}>›</Text></Pressable>)}
      {!people.some((person) => person.role === "psychologist") && <Text style={styles.emptyHint}>No verified psychologists are listed yet.</Text>}
      <Text style={[styles.sectionLabel, styles.peopleLabel]}>COMMUNITY MEMBERS</Text>
      {people.filter((person) => person.role !== "psychologist").map((person) => <Pressable key={person.id} style={styles.chatRow} onPress={() => void openPerson(person)} accessibilityLabel={`${person.display_name}${onlineIds.has(person.id) ? ", online" : ""}`}><View style={styles.personAvatarWrap}><View style={styles.personAvatar}><Text style={styles.chatAvatarText}>{person.display_name.slice(0, 1).toUpperCase()}</Text></View>{onlineIds.has(person.id) && <View style={styles.onlineDot} />}</View><View style={styles.chatRowText}><Text style={styles.chatName}>{person.display_name}</Text><Text style={styles.smallMuted}>GWIZA community member</Text></View><Text style={styles.rowArrow}>›</Text></Pressable>)}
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
            {people.map((person) => <Pressable key={person.id} style={styles.memberOption} onPress={() => setGroupPeople((ids) => ids.includes(person.id) ? ids.filter((id) => id !== person.id) : [...ids, person.id])}><Text style={[styles.memberCheck, groupPeople.includes(person.id) && styles.memberCheckOn]}>{groupPeople.includes(person.id) ? "✓" : ""}</Text><Text style={styles.chatName}>{person.display_name}</Text></Pressable>)}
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
          <Pressable style={styles.dangerButton} onPress={() => {
            setConfirmDeleteChat(actionChat);
            setActionChat(null);
          }}><Text style={styles.dangerButtonText}>Delete chat</Text></Pressable>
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
  const [history, setHistory] = useState<{ score: number; created_at: string }[]>([]);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const draftKey = `gwiza-checkin-draft-${profile.id}-${new Date().getFullYear()}-${new Date().getMonth() + 1}-${new Date().getDate()}`;
  const [draftReadyKey, setDraftReadyKey] = useState("");
  useEffect(() => {
    let active = true;
    const loadHistory = async () => {
      const { data, error } = await client.from("mood_checkins").select("score,created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(14);
      if (!active) return;
      if (error) { setMessage(error.message); return; }
      const items = (data ?? []) as typeof history;
      setHistory(items);
      setDone(items.some((item) => new Date(item.created_at).toDateString() === new Date().toDateString()));
    };
    void loadHistory();
    const channel = client.channel(`mobile-checkins-live-${profile.id}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "mood_checkins", filter: `user_id=eq.${profile.id}`,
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
  }, [client, profile.id]);
  useEffect(() => {
    let active = true;
    setDraftReadyKey("");
    void SecureStore.getItemAsync(draftKey).then((saved) => {
      if (!active || !saved) return;
      const draft = JSON.parse(saved) as { score?: unknown; note?: unknown; tags?: unknown };
      if ((draft.score === null || (typeof draft.score === "number" && moods.some((mood) => mood.score === draft.score)))
        && typeof draft.note === "string" && Array.isArray(draft.tags)) {
        setScore(typeof draft.score === "number" ? draft.score : null);
        setNote(draft.note);
        setTags(draft.tags.filter((tag): tag is string => typeof tag === "string"));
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
    const operation = done || (!score && !note && !tags.length)
      ? SecureStore.deleteItemAsync(draftKey)
      : SecureStore.setItemAsync(draftKey, JSON.stringify({ score, note, tags }));
    void operation.catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Could not save your check-in draft."));
  }, [done, draftKey, draftReadyKey, note, score, tags]);
  async function save() {
    if (!score) { setMessage("Choose the feeling closest to today. There is no wrong answer."); return; }
    setBusy(true);
    try {
      const { error } = await client.from("mood_checkins").insert({ user_id: profile.id, score, tags, note: note.trim() || null });
      if (error) { setMessage(error.message); return; }
      setDone(true);
      setMessage("Your check-in is saved. Thank you for taking a moment for yourself.");
      setHistory((items) => [{ score, created_at: new Date().toISOString() }, ...items]);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not save your check-in.");
    } finally {
      setBusy(false);
    }
  }
  const supportOptions = ["Rest a little", "Talk to someone", "Get outside", "Ask for school help", "Enjoy a small win", "Take things slowly", "Not sure yet"];
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>A SMALL MOMENT FOR YOU</Text><Text style={styles.pageTitle}>Today's weather</Text><Text style={styles.bodyText}>A quick check-in with yourself—no grades, pressure, or wrong answers.</Text>
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>If today had a feeling, which fits?</Text><Text style={styles.smallMuted}>Pick the closest one, even if it is complicated.</Text>
      <View style={styles.moods}>{moods.map((mood) => <Pressable key={mood.score} style={[styles.moodOption, score === mood.score && styles.moodSelected]} onPress={() => setScore(mood.score)} disabled={!draftReadyKey || done} accessibilityRole="button" accessibilityState={{ selected: score === mood.score }}><Text style={styles.moodFace}>{mood.face}</Text><Text style={[styles.moodLabel, score === mood.score && styles.greenText]}>{mood.label}</Text></Pressable>)}</View>
      {score && <Text style={styles.moodHint}>{moods.find((mood) => mood.score === score)?.label === "Heavy" ? "You don't need to carry a hard moment by yourself." : "Every feeling is allowed to be here."}</Text>}
      <Text style={[styles.label, styles.noteCaption]}>WHAT COULD MAKE TODAY A LITTLE KINDER?</Text>
      <View style={styles.supportChips}>{supportOptions.map((option) => <Pressable key={option} style={[styles.supportChip, tags.includes(option) && styles.supportChipActive]} onPress={() => setTags((current) => current.includes(option) ? current.filter((tag) => tag !== option) : [...current, option])} disabled={!draftReadyKey || done}><Text style={[styles.supportChipText, tags.includes(option) && styles.greenText]}>{option}</Text></Pressable>)}</View>
      {tags.length > 0 && <View style={styles.nextStep}><Text style={styles.promptLabel}>A GENTLE NEXT STEP</Text><Text style={styles.promptText}>If it feels right, you could try: {tags[0].toLowerCase()}.</Text></View>}
      <Text style={[styles.label, styles.noteCaption]}>ANYTHING TO REMEMBER? · OPTIONAL</Text>
      <TextInput style={[styles.input, styles.noteInput]} multiline value={note} onChangeText={setNote} editable={Boolean(draftReadyKey === draftKey && !done)} placeholder="A thought, a small win, or nothing at all." placeholderTextColor={colors.muted} maxLength={1000} />
      <Pressable style={[styles.primary, (busy || done) && styles.disabled]} onPress={() => void save()} disabled={busy || done}><Text style={styles.primaryText}>{done ? "Checked in for today ✓" : busy ? "Saving…" : "Save my check-in   →"}</Text></Pressable>
      {message ? <Text style={styles.successText}>{message}</Text> : null}
      {!done && <Text style={styles.draftStatus}>{draftReadyKey === draftKey && (score || tags.length || note) ? "Unfinished answers are saved securely on this device." : "Your unfinished answers stay on this device."}</Text>}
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
    {entries.map((entry) => <Pressable style={styles.entryRow} key={entry.id} onPress={() => { setEditing(entry.id); setTitle(entry.title); setContent(entry.content); }}><View style={styles.chatRowText}><Text style={styles.chatName}>{entry.title}</Text><Text style={styles.smallMuted} numberOfLines={2}>{entry.content}</Text><Text style={styles.entryDate}>{new Date(entry.created_at).toLocaleDateString()}</Text></View><Text style={styles.rowArrow}>›</Text></Pressable>)}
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
  const [invitation, setInvitation] = useState("");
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
  async function redeemInvite() {
    const { error } = await client.rpc("redeem_psychologist_invite", { invite_code: invitation.trim() });
    if (error) onError(error.message);
    else Alert.alert("Invitation accepted", "Your verified psychologist access is ready. Sign out and back in to refresh your account.");
  }
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <Text style={styles.eyebrow}>YOUR ACCOUNT, YOUR CHOICES</Text><Text style={styles.pageTitle}>Profile & settings</Text>
    <View style={styles.card}><Pressable style={styles.profileAvatar} onPress={() => void pickAvatar()}>{avatarUrl ? <Image source={{ uri: avatarUrl }} style={styles.profilePhoto} /> : <Text style={styles.profileInitial}>{name.trim().slice(0, 1).toUpperCase()}</Text>}</Pressable><Pressable onPress={() => void pickAvatar()}><Text style={styles.linkText}>Change profile photo</Text></Pressable><Text style={[styles.sectionTitle, styles.nameHeading]}>{name}</Text><Text style={styles.smallMuted}>{roleOptions.find((option) => option.value === profile.role)?.label ?? profile.role}</Text><Text style={[styles.label, styles.fieldGap]}>DISPLAY NAME</Text><TextInput style={styles.input} value={name} onChangeText={setName} maxLength={70} /><Text style={styles.label}>EMAIL ADDRESS</Text><TextInput style={[styles.input, styles.readOnly]} value={session.user.email ?? ""} editable={false} /><Text style={styles.label}>SCHOOL OR COMMUNITY</Text><TextInput style={styles.input} value={school} onChangeText={setSchool} maxLength={100} placeholder="Optional" placeholderTextColor={colors.muted} /><Pressable style={styles.primary} onPress={() => void saveProfile()} disabled={busy}><Text style={styles.primaryText}>Save profile</Text></Pressable></View>
    <View style={styles.card}><Text style={styles.sectionTitle}>Account security</Text><Text style={styles.smallMuted}>Confirm your current password before changing it.</Text><View style={styles.passwordLabel}><Text style={styles.label}>Current password</Text><Pressable onPress={() => setShowCurrentPassword(!showCurrentPassword)}><Text style={styles.showPassword}>{showCurrentPassword ? "Hide" : "Show"}</Text></Pressable></View><TextInput style={styles.input} value={currentPassword} onChangeText={setCurrentPassword} placeholder="Current password" placeholderTextColor={colors.muted} secureTextEntry={!showCurrentPassword} autoComplete="current-password" /><View style={styles.passwordLabel}><Text style={styles.label}>New password</Text><Pressable onPress={() => setShowNewPassword(!showNewPassword)}><Text style={styles.showPassword}>{showNewPassword ? "Hide" : "Show"}</Text></Pressable></View><TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="New password (8+ characters)" placeholderTextColor={colors.muted} secureTextEntry={!showNewPassword} autoComplete="new-password" /><Pressable style={styles.softButton} onPress={() => void savePassword()} disabled={busy}><Text style={styles.softButtonText}>Update password</Text></Pressable></View>
    <View style={styles.card}><Text style={styles.sectionTitle}>Need professional support?</Text><Text style={styles.bodyText}>Reach a verified psychologist through the GWIZA community, or ask a trusted adult to help you find support.</Text></View>
    {profile.role !== "psychologist" && profile.role !== "admin" && <View style={styles.card}><Text style={styles.sectionTitle}>Psychologist invitation</Text><Text style={styles.smallMuted}>Registered professionals can verify their access with a one-use administrator code.</Text><TextInput style={styles.input} value={invitation} onChangeText={setInvitation} placeholder="Invitation code" placeholderTextColor={colors.muted} autoCapitalize="characters" /><Pressable style={styles.softButton} onPress={() => void redeemInvite()}><Text style={styles.softButtonText}>Verify invitation</Text></Pressable></View>}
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
  themeButton: { width: 35, height: 35, marginLeft: "auto", alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: c.surfaceAlt }, themeGlyph: { color: c.ink, fontSize: 18 },
  screen: { flex: 1 }, bottomBar: { height: 59, flexDirection: "row", alignItems: "center", justifyContent: "space-around", paddingBottom: 3, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line, backgroundColor: c.surface, elevation: 8 },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2 }, tabGlyph: { color: c.muted, fontSize: 22, lineHeight: 24 }, tabLabel: { color: c.muted, fontSize: 10 }, tabActive: { color: c.blue, fontWeight: "700" },
  authWrap: { flex: 1, backgroundColor: c.background }, authScroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 22, paddingVertical: 24 },
  authLogo: { width: 42, height: 42, alignItems: "center", justifyContent: "center", marginBottom: 17, borderRadius: 14, overflow: "hidden" }, authLogoImage: { width: 42, height: 42 },
  authEyebrow: { color: c.greenDark, fontSize: 9, fontWeight: "800", letterSpacing: 1.5 }, authTitle: { marginTop: 14, color: c.ink, fontSize: 32, lineHeight: 38, fontWeight: "600", letterSpacing: -1.3 },
  greenText: { color: c.green, fontWeight: "700" }, authIntro: { maxWidth: 350, marginTop: 8, marginBottom: 20, color: c.muted, fontSize: 12, lineHeight: 19 },
  authCard: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface }, authTabs: { flexDirection: "row", padding: 3, marginBottom: 12, borderRadius: 8, backgroundColor: c.surfaceAlt },
  authTab: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 33, borderRadius: 6 }, authTabActive: { backgroundColor: c.surface }, authTabText: { color: c.ink, fontSize: 10, fontWeight: "600" },
  field: { marginBottom: 11 }, label: { marginBottom: 6, color: c.ink, fontSize: 10, fontWeight: "700" }, input: { minHeight: 43, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 7, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, color: c.ink, fontSize: 12 },
  passwordLabel: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, showPassword: { marginBottom: 6, color: c.greenDark, fontSize: 10, fontWeight: "600" },
  roleRow: { gap: 6, paddingBottom: 11 }, roleChip: { paddingHorizontal: 9, paddingVertical: 7, borderRadius: 20, borderWidth: 1, borderColor: c.line }, roleSelected: { borderColor: c.green, backgroundColor: c.greenSoft }, roleText: { color: c.muted, fontSize: 9 }, roleTextActive: { color: c.greenDark, fontWeight: "700" },
  primary: { minHeight: 42, alignItems: "center", justifyContent: "center", marginTop: 7, paddingHorizontal: 12, borderRadius: 7, backgroundColor: c.blue }, primaryText: { color: "#fff", fontSize: 11, fontWeight: "700" }, disabled: { opacity: .6 },
  safetyText: { marginTop: 15, color: c.muted2, fontSize: 9, lineHeight: 15 }, errorBanner: { paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.surfaceAlt }, errorText: { color: c.danger, fontSize: 10, lineHeight: 15 },
  page: { flex: 1, backgroundColor: c.background }, pageContent: { padding: 13, paddingBottom: 20 }, sectionHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  homePageContent: { paddingBottom: 28 }, homeIntro: { marginBottom: 11 },
  homeHero: { position: "relative", overflow: "hidden", marginTop: 3, padding: 15, borderRadius: 12, backgroundColor: c.blueDark },
  homeHeroKicker: { color: "#d8edf6", fontSize: 8, fontWeight: "800", letterSpacing: 1 },
  homeHeroTitle: { maxWidth: 340, marginTop: 9, color: "#fff", fontSize: 20, lineHeight: 25, fontWeight: "700", letterSpacing: -.4 },
  homeHeroCopy: { maxWidth: 350, marginTop: 5, color: "#e4f0f5", fontSize: 10, lineHeight: 16 },
  homeHeroButton: { alignSelf: "flex-start", minHeight: 35, justifyContent: "center", marginTop: 11, paddingHorizontal: 11, borderRadius: 7, backgroundColor: "#fff" },
  homeHeroButtonText: { color: c.blueDark, fontSize: 10, fontWeight: "700" },
  homeHeroOrb: { position: "absolute", right: -37, bottom: -53, width: 142, height: 142, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.22)", borderRadius: 72, backgroundColor: "rgba(255,255,255,0.07)" },
  homeHeroHeart: { color: "rgba(255,255,255,0.44)", fontSize: 64 },
  homeSupportCallout: { minHeight: 65, flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, borderWidth: 1, borderColor: c.greenSoft, backgroundColor: c.surface },
  homeSupportIcon: { width: 34, height: 34, overflow: "hidden", borderRadius: 10, backgroundColor: c.blueSoft, color: c.blueDark, textAlign: "center", textAlignVertical: "center", fontSize: 18, fontWeight: "700" },
  homeSupportCopy: { flex: 1, gap: 3 }, homeSupportTitle: { color: c.ink, fontSize: 10, fontWeight: "700" }, homeSupportCaption: { color: c.muted, fontSize: 9 },
  homeStats: { gap: 6, marginTop: 9 }, homeStatCard: { minHeight: 66, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface },
  homeStatIcon: { width: 34, height: 34, overflow: "hidden", borderRadius: 10, backgroundColor: c.greenSoft, color: c.greenDark, textAlign: "center", textAlignVertical: "center", fontSize: 19, fontWeight: "700" }, homeJournalIcon: { color: c.blueDark, backgroundColor: c.blueSoft }, homeStreakIcon: { color: "#d39448", backgroundColor: "#fbf1e4" },
  homeStatCopy: { flex: 1, gap: 2 }, homeStatLabel: { color: c.muted, fontSize: 8, fontWeight: "800", letterSpacing: .55 }, homeStatValue: { color: c.ink, fontSize: 19, lineHeight: 22, fontWeight: "700" }, homeStatCaption: { color: c.muted2, fontSize: 9 },
  homeProfessionalList: { gap: 8, paddingTop: 5, paddingBottom: 2 }, homeProfessionalCard: { width: 126, minHeight: 132, alignItems: "center", gap: 4, padding: 9, borderRadius: 9, borderWidth: 1, borderColor: c.line, backgroundColor: c.surfaceAlt },
  homeProfessionalAvatar: { position: "relative", width: 50, height: 50, alignItems: "center", justifyContent: "center", overflow: "hidden", borderWidth: 2, borderColor: c.surface, borderRadius: 25, backgroundColor: c.greenSoft },
  homeProfessionalPhoto: { width: 50, height: 50, borderRadius: 25 }, personPhoto: { width: 34, height: 34, borderRadius: 17 },
  homeProfessionalDot: { position: "absolute", right: 0, bottom: 1, width: 11, height: 11, borderWidth: 2, borderColor: c.surface, borderRadius: 6, backgroundColor: "#9aa4a0" },
  homeProfessionalDotOnline: { backgroundColor: "#39b876" }, homeProfessionalName: { maxWidth: "100%", color: c.ink, fontSize: 10, fontWeight: "700" },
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
  mobileChat: { flex: 1, backgroundColor: c.background }, chatTop: { minHeight: 55, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line, backgroundColor: c.surface },
  backButton: { width: 37, height: 37, alignItems: "center", justifyContent: "center" }, backText: { color: c.greenDark, fontSize: 30, lineHeight: 32 }, chatTopText: { gap: 3 }, anonBanner: { paddingHorizontal: 12, paddingVertical: 9, color: c.greenDark, backgroundColor: c.greenSoft, fontSize: 9 },
  chatScroll: { flex: 1 }, chatContent: { flexGrow: 1, justifyContent: "flex-end", gap: 9, padding: 12 },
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
  card: { marginTop: 10, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, shadowColor: c.blueDark, shadowOpacity: .05, shadowRadius: 8, elevation: 1 }, moods: { flexDirection: "row", gap: 5, marginTop: 12, marginBottom: 9 }, moodOption: { flex: 1, minHeight: 60, alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 8, borderWidth: 1, borderColor: c.line }, moodSelected: { borderColor: c.green, backgroundColor: c.greenSoft }, moodFace: { fontSize: 21 }, moodLabel: { color: c.muted, fontSize: 9 },
  moodHint: { marginTop: 3, color: c.greenDark, fontSize: 10, lineHeight: 15 }, supportChips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }, supportChip: { minHeight: 32, alignItems: "center", justifyContent: "center", paddingHorizontal: 9, borderRadius: 16, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface }, supportChipActive: { borderColor: c.green, backgroundColor: c.greenSoft }, supportChipText: { color: c.muted, fontSize: 10 },
  nextStep: { marginTop: 10, padding: 10, borderRadius: 8, backgroundColor: c.greenSoft }, draftStatus: { marginTop: 8, color: c.muted2, fontSize: 9, lineHeight: 14 },
  noteCaption: { marginTop: 11 }, noteInput: { minHeight: 72, textAlignVertical: "top" }, successText: { marginTop: 8, color: c.greenDark, fontSize: 11, lineHeight: 16 }, historyRow: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, historyMood: { marginLeft: "auto", color: c.ink, fontSize: 10 },
  journalHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, linkText: { color: c.greenDark, fontSize: 10, fontWeight: "700" }, promptCard: { marginTop: 9, marginBottom: 10, padding: 10, borderRadius: 8, backgroundColor: c.greenSoft }, promptLabel: { color: c.greenDark, fontSize: 9, fontWeight: "700" }, promptText: { marginTop: 6, marginBottom: 6, color: c.ink, fontSize: 11, lineHeight: 17 },
  journalPaths: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 11 }, journalPath: { minHeight: 32, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, borderRadius: 16, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface }, journalPathActive: { borderColor: c.green, backgroundColor: c.greenSoft }, journalPathText: { color: c.muted, fontSize: 9, fontWeight: "600" },
  journalInput: { minHeight: 130, marginTop: 8, textAlignVertical: "top" }, privateText: { marginTop: 9, color: c.muted, fontSize: 10 }, wordCount: { marginTop: 5, color: c.muted2, fontSize: 9 }, entryRow: { flexDirection: "row", alignItems: "center", minHeight: 60, paddingHorizontal: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, entryDate: { marginTop: 4, color: c.muted2, fontSize: 9 },
  profileAvatar: { width: 53, height: 53, alignItems: "center", justifyContent: "center", overflow: "hidden", marginBottom: 9, borderRadius: 27, backgroundColor: c.greenSoft }, profilePhoto: { width: 53, height: 53 }, profileInitial: { color: c.greenDark, fontSize: 20, fontWeight: "700" }, nameHeading: { marginTop: 8 }, fieldGap: { marginTop: 15 }, readOnly: { color: c.muted }, softButton: { minHeight: 38, alignItems: "center", justifyContent: "center", marginTop: 9, borderRadius: 7, borderWidth: 1, borderColor: c.line }, softButtonText: { color: c.ink, fontSize: 10, fontWeight: "600" }, signOutButton: { minHeight: 40, alignItems: "center", justifyContent: "center", marginTop: 13, borderRadius: 8, borderWidth: 1, borderColor: c.line }, signOutText: { color: c.danger, fontSize: 10, fontWeight: "700" },
  modalBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 18, backgroundColor: "rgba(0,0,0,0.42)" }, modalCard: { width: "100%", maxHeight: "85%", padding: 16, borderRadius: 13, backgroundColor: c.surface }, memberList: { maxHeight: 220, marginTop: 4 }, memberOption: { flexDirection: "row", alignItems: "center", gap: 9, minHeight: 39, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, memberCheck: { width: 17, height: 17, borderWidth: 1, borderColor: c.line, borderRadius: 4, color: c.green, textAlign: "center", fontSize: 12 }, memberCheckOn: { borderColor: c.green, backgroundColor: c.greenSoft }, modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: 9, marginTop: 13 }, dangerButton: { minHeight: 40, alignItems: "center", justifyContent: "center", marginTop: 8, paddingHorizontal: 12, borderRadius: 7, backgroundColor: c.danger }, dangerButtonText: { color: "#fff", fontSize: 10, fontWeight: "700" },
});
