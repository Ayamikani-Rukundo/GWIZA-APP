import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, BookHeart, CalendarDays, Check, ChevronDown, Languages,
  CheckCheck, CircleHelp, Compass, CornerUpLeft, Download, Eye, EyeOff,
  FileDown, Flame, Forward, Heart, LogOut, Menu, MessageCircle, Moon,
  LayoutDashboard, MoreHorizontal, Pencil, Plus, Search, Send, Settings, ShieldCheck, Smile,
  Sparkles, Sun, Trash2, TriangleAlert, Users, X,
} from "lucide-react";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { createPortal } from "react-dom";
import { getErrorMessage, isSupabaseConfigured, supabase } from "./supabase";
import { observeDomLanguage } from "./dom-i18n";
import type { Language } from "./i18n";
import type { AppRole, ChatMessage, Conversation, MessageDelivery, MessageReaction, Profile } from "./supabase";

type AuthMode = "signin" | "signup";
type View = "home" | "chats" | "checkin" | "journal" | "people" | "appointments" | "school" | "psychologist" | "settings" | "admin";
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

type SchoolOption = { id: string; name: string; nesa_code: string | null; is_registered: boolean; is_pending: boolean };
type SignInAudience = "student" | "school" | "professional";

function initials(name = "") {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "G";
}

function roleLabel(role: AppRole) {
  if (role === "admin") return "GWIZA administrator";
  if (role === "school") return "School";
  if (role === "pending_school") return "School request pending";
  if (role === "psychologist") return "Verified psychologist";
  if (role === "student") return "Student";
  return "Community member";
}

function formatTime(date: string) {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(date));
}

function dateKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function calculateCheckinStreak(entries: { created_at: string }[]) {
  const days = new Set(entries.map((entry) => dateKey(new Date(entry.created_at))));
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  if (!days.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (streak < 60 && days.has(dateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

type ConfirmationRequest = {
  title: string;
  message: string;
  confirmLabel: string;
  confirmationText?: string;
  onConfirm: () => void;
};

function LanguageToggle({ language, onToggle }: { language: Language; onToggle: () => void }) {
  const label = language === "en" ? "Translate" : "Hindura ururimi";
  const targetLabel = language === "en" ? "Translate to Kinyarwanda" : "Hindura mu Cyongereza";
  return (
    <button type="button" className="language-toggle" onClick={onToggle} title={targetLabel} aria-label={targetLabel}>
      <Languages size={14} />
      {label}
    </button>
  );
}

function ConfirmationDialog({ request, onClose }: { request: ConfirmationRequest | null; onClose: () => void }) {
  const [typedText, setTypedText] = useState("");
  useEffect(() => setTypedText(""), [request]);
  if (!request || typeof document === "undefined") return null;
  const confirmationMatches = !request.confirmationText || typedText === request.confirmationText;
  return createPortal(
    <div className="confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="confirm-card" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <span className="confirm-icon"><TriangleAlert size={17} /></span>
        <h2 id="confirm-title">{request.title}</h2>
        <p>{request.message}</p>
        {request.confirmationText && <label className="confirm-type-label">
          Type the school name exactly to confirm: <b data-no-translate>{request.confirmationText}</b>
          <input autoComplete="off" value={typedText} onChange={(event) => setTypedText(event.target.value)} aria-label="Type school name to confirm" placeholder="Enter school name" />
        </label>}
        <div className="confirm-actions">
          <button type="button" className="soft-button" onClick={onClose}>Cancel</button>
          <button type="button" className="confirm-danger" disabled={!confirmationMatches} onClick={() => { onClose(); request.onConfirm(); }}>{request.confirmLabel}</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dark, setDark] = useState(() => localStorage.getItem("gwiza-theme") === "dark");
  const [language, setLanguage] = useState<Language>(() => localStorage.getItem("gwiza-language") === "rw" ? "rw" : "en");
  const [installPrompt, setInstallPrompt] = useState<InstallEvent | null>(null);
  const [notice, setNotice] = useState("");
  const toggleLanguage = () => setLanguage((current) => current === "en" ? "rw" : "en");

  useEffect(() => {
    localStorage.setItem("gwiza-language", language);
    return observeDomLanguage(language);
  }, [language]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => {
      setNotice((current) => current === notice ? "" : current);
    }, 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", dark ? "#000000" : "#f8faf8");
    localStorage.setItem("gwiza-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }
    let active = true;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) setNotice(error.message);
      if (active) {
        setSession(data.session);
        setAuthLoading(false);
      }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event: AuthChangeEvent, nextSession) => {
      setSession(nextSession);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const client = supabase;
    if (!client || !session?.user.id) {
      setProfile(null);
      return;
    }
    let active = true;
    void client.from("profiles").select("*").eq("id", session.user.id).single()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setNotice(`Couldn't load your profile: ${error.message}`);
        else setProfile(data as Profile);
      });
    const channel = client.channel(`profile-live-${session.user.id}`)
      .on("postgres_changes", {
        event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${session.user.id}`,
      }, (payload) => {
        if (active) setProfile(payload.new as Profile);
      })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setNotice("Live profile updates are temporarily unavailable.");
        }
      });
    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, [session]);

  const toggleTheme = () => setDark((value) => !value);

  if (authLoading) return <div className="loading-screen"><div className="loading-mark">g</div><span>Making space for you…</span></div>;
  if (session && profile?.role === "pending_school") {
    return <main className="pending-approval-page">
      <section className="pending-approval-card">
        <LanguageToggle language={language} onToggle={toggleLanguage} />
        <img src="/gwiza-logo.png" alt="" />
        <span className="eyebrow">SCHOOL ACCESS REVIEW</span>
        <h1>Request received<span>.</span></h1>
        <p>The GWIZA administrator will verify the request with the school before enabling access. No confirmation email or code is needed.</p>
        <div><small>School</small><b>{profile.school || "Participating school"}</b></div>
        <div><small>Request email</small><b>{session.user.email}</b></div>
        <p className="pending-approval-hint">After approval, sign in with the email and password you chose. For your safety, the GWIZA administrator should verify the request using a known school contact—not details from this request alone.</p>
        <button className="soft-button" onClick={() => void supabase!.auth.signOut()}>Sign out</button>
      </section>
    </main>;
  }
  if (session && profile) {
    return <Workspace session={session} profile={profile} dark={dark} onToggleTheme={toggleTheme} language={language} onToggleLanguage={toggleLanguage} onNotice={setNotice} notice={notice} />;
  }
  if (session && !profile) {
    return <div className="loading-screen"><div className="loading-mark">g</div><span>{notice || "Preparing your private space…"}</span></div>;
  }
  return <Landing dark={dark} language={language} onToggleLanguage={toggleLanguage} onToggleTheme={toggleTheme} installPrompt={installPrompt} onInstallConsumed={() => setInstallPrompt(null)} notice={notice} />;
}

function Landing({
  dark, language, onToggleLanguage, onToggleTheme, installPrompt, onInstallConsumed, notice,
}: {
  dark: boolean;
  language: Language;
  onToggleLanguage: () => void;
  onToggleTheme: () => void;
  installPrompt: InstallEvent | null;
  onInstallConsumed: () => void;
  notice: string;
}) {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [showPassword, setShowPassword] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [formMessage, setFormMessage] = useState("");
  const [showGuide, setShowGuide] = useState<"phone" | "desktop" | null>(null);
  const [installMessage, setInstallMessage] = useState("");
  const [signInAudience, setSignInAudience] = useState<SignInAudience>("student");
  const [schools, setSchools] = useState<SchoolOption[]>([]);
  const [selectedSchoolId, setSelectedSchoolId] = useState("");
  const [schoolSearch, setSchoolSearch] = useState("");
  const [schoolMenuOpen, setSchoolMenuOpen] = useState(false);
  const [activeSchoolIndex, setActiveSchoolIndex] = useState(-1);
  const [form, setForm] = useState({ email: "", password: "", name: "" });
  const androidUrl = import.meta.env.VITE_ANDROID_APK_URL?.trim() || "/downloads/Gwiza-v15.0.0.apk";
  const selectedSchool = schools.find((school) => school.id === selectedSchoolId) ?? null;
  const visibleSchools = schools.filter((school) => school.name.toLowerCase().includes(schoolSearch.trim().toLowerCase()));

  function chooseSchool(id: string) {
    const school = schools.find((option) => option.id === id);
    setSelectedSchoolId(id);
    setSchoolSearch(school?.name ?? "Other / not listed");
    setSchoolMenuOpen(false);
    setActiveSchoolIndex(-1);
  }

  function handleSchoolKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSchoolMenuOpen(true);
      setActiveSchoolIndex((current) => Math.min(current + 1, visibleSchools.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSchoolMenuOpen(true);
      setActiveSchoolIndex((current) => current <= 0 ? visibleSchools.length : current - 1);
    } else if (event.key === "Escape") {
      setSchoolMenuOpen(false);
    } else if (event.key === "Enter" && schoolMenuOpen) {
      event.preventDefault();
      chooseSchool(visibleSchools[Math.max(activeSchoolIndex, 0)]?.id ?? "other");
    }
  }

  useEffect(() => {
    if (mode !== "signup" || !supabase) return;
    let active = true;
    void supabase.rpc("list_public_gwiza_schools").then(({ data, error }) => {
      if (!active) return;
      if (error?.code === "PGRST202") setFormMessage("The participating school list is unavailable. The school workflow migration may not be applied yet; ask the administrator to apply the latest migration, then reload.");
      else if (error) setFormMessage(`Participating schools could not be loaded: ${error.message}`);
      else setSchools((data ?? []) as SchoolOption[]);
    });
    return () => { active = false; };
  }, [mode]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormMessage("");
    if (!supabase) {
      setFormMessage("Connect your Supabase project first. Add its project URL and public anon key to .env.local, then restart npm run dev.");
      return;
    }
    setFormBusy(true);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email: form.email.trim(), password: form.password });
        if (error) throw error;
      } else {
        if (selectedSchoolId === "other") throw new Error("GWIZA is currently onboarding the participating schools listed here. Please contact the GWIZA team to request that another school be added.");
        if (!selectedSchoolId) throw new Error("Choose a participating school to register.");
        if (!selectedSchool) throw new Error("Choose a school from the list.");
        if (selectedSchool.is_registered) throw new Error("This school already has a GWIZA account. Sign in with that account or contact the GWIZA administrator.");
        if (selectedSchool.is_pending) throw new Error("This school already has a request awaiting the GWIZA administrator's review.");
        const response = await fetch("/api/school/request-registration", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            displayName: form.name.trim(),
            email: form.email.trim(),
            password: form.password,
            schoolId: selectedSchoolId,
          }),
        });
        const responseText = await response.text();
        let result: { error?: string; schoolName?: string } | null = null;
        try { result = JSON.parse(responseText) as { error?: string; schoolName?: string }; } catch {}
        if (!response.ok) {
          if (response.status === 404 || response.status === 405) throw new Error("The school registration API is not running on this server. Deploy the site to Vercel or run it with `vercel dev`, then try again.");
          throw new Error(result?.error ?? `The school request failed (HTTP ${response.status}). Check the deployed API logs and server configuration.`);
        }
        setMode("signin");
        setForm((current) => ({ ...current, password: "" }));
        setFormMessage(`${result?.schoolName ?? selectedSchool.name} request submitted. The GWIZA administrator will verify and approve it; no confirmation email or code is required. Sign in with your chosen credentials after approval.`);
      }
    } catch (error) {
      setFormMessage(getErrorMessage(error));
    } finally {
      setFormBusy(false);
    }
  }

  async function startInstall() {
    if (!installPrompt) {
      setInstallMessage("Open this page in Chrome or Edge, then choose Install app from the address-bar icon or browser menu.");
      return;
    }
    try {
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      setInstallMessage(outcome === "accepted" ? "GWIZA APP is installing. Pin it from the taskbar or dock for quick access." : "No problem. You can install GWIZA APP later from your browser menu.");
      onInstallConsumed();
    } catch (error) {
      setInstallMessage(`The browser could not start installation: ${getErrorMessage(error)}`);
    }
  }

  return (
    <main className="landing">
      <section className="welcome-panel">
        {showGuide ? (
          <InstallGuide
            kind={showGuide}
            androidUrl={androidUrl}
            installAvailable={Boolean(installPrompt)}
            message={installMessage}
            language={language}
            onToggleLanguage={onToggleLanguage}
            onBack={() => { setShowGuide(null); setInstallMessage(""); }}
            onInstall={() => void startInstall()}
          />
        ) : (
          <>
            <div className="brand-row">
              <img className="brand-logo" src="/gwiza-logo.png" alt="GWIZA APP" />
              <span className="brand-name">GWIZA APP<span className="brand-dot">.</span></span>
              <LanguageToggle language={language} onToggle={onToggleLanguage} />
              <button className="icon-button welcome-theme" onClick={onToggleTheme} aria-label="Toggle color theme">
                {dark ? <Sun size={17} /> : <Moon size={17} />}
              </button>
            </div>
            <div className="welcome-main">
              <div className="welcome-copy">
                <div className="eyebrow"><span className="eyebrow-line" /> A CALMER SPACE TO CONNECT</div>
                <h1>You don't have to<br /><span>carry it alone.</span></h1>
                <p className="welcome-description">A thoughtful, private place to check in, write things out, and connect with people who understand.</p>
                <div className="welcome-points">
                  <span><ShieldCheck size={15} /> Share at your own pace</span>
                  <span><MessageCircle size={15} /> Find your support circle</span>
                  <span><Heart size={15} /> A little care, every day</span>
                </div>
                <p className="safety-note">GWIZA APP offers peer support, not diagnosis or emergency care. If you feel unsafe or need urgent help, contact a trusted adult, school counsellor, or local emergency services.</p>
              </div>
              <div className="install-pointers" aria-hidden="true">
                <div className="install-pointer"><span>DESKTOP</span><div><Flame className="pointer-flame" size={40} /><ArrowDown className="pointer-arrow" size={86} strokeWidth={3} /><Flame className="pointer-flame" size={40} /></div></div>
                <div className="install-pointer"><span>ANDROID PHONE</span><div><Flame className="pointer-flame" size={40} /><ArrowDown className="pointer-arrow" size={86} strokeWidth={3} /><Flame className="pointer-flame" size={40} /></div></div>
              </div>
              <div className="install-actions">
                <button className="install-card" onClick={() => { setInstallMessage(""); setShowGuide("desktop"); }}>
                  <span className="install-card-icon"><Download size={18} /></span>
                  <span><strong>Use on desktop</strong><small>Install the web app</small></span>
                  <ArrowRight size={16} className="install-arrow" />
                </button>
                <button className="install-card" onClick={() => { setInstallMessage(""); setShowGuide("phone"); }}>
                  <span className="install-card-icon phone-icon"><Activity size={18} /></span>
                  <span><strong>Use on phone</strong><small>Get the Android app</small></span>
                  <ArrowRight size={16} className="install-arrow" />
                </button>
              </div>
              <div className="welcome-footer"><span>✦</span> You choose what to share. Listening is support, too.</div>
            </div>
          </>
        )}
      </section>

      <section className="auth-panel">
        <div className="auth-topline">
          <span className="eyebrow">YOUR SPACE, YOUR PACE</span>
          <LanguageToggle language={language} onToggle={onToggleLanguage} />
          <button className="icon-button" onClick={onToggleTheme} aria-label="Toggle color theme">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
        </div>
        <div className="auth-content">
          <div className="auth-mark">GWIZA APP <span>peer support</span></div>
          <h2>{mode === "signin" ? "Welcome back." : "Register your school."}</h2>
          <p className="auth-subtitle">{mode === "signin" ? "Sign in to your support space." : "Request school access. The GWIZA administrator will review it before the account is activated."}</p>
          <div className="auth-tabs" role="tablist">
            <button className={mode === "signin" ? "active" : ""} onClick={() => { setMode("signin"); setFormMessage(""); }}>Sign in</button>
            <button className={mode === "signup" ? "active" : ""} onClick={() => { setMode("signup"); setFormMessage(""); }}>Register school</button>
          </div>
          {mode === "signin" && <div className="signin-audience" aria-label="Choose account type">
            {([["student", "Student"], ["school", "School"], ["professional", "Psychologist / Admin"]] as const).map(([key, label]) =>
              <button type="button" className={`audience-${key} ${signInAudience === key ? "active" : ""}`} key={key} onClick={() => setSignInAudience(key)}>{label}</button>)}
          </div>}
          <form className="auth-form" onSubmit={(event) => void submit(event)}>
            {mode === "signup" && (
              <>
                <label>Your full name<input autoComplete="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="School account manager" required maxLength={70} /></label>
                <div className="school-combobox" onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    window.setTimeout(() => setSchoolMenuOpen(false), 0);
                  }
                }}>
                  <label htmlFor="school-choice">Participating school</label>
                  <div className="school-combobox-control">
                    <Search size={15} aria-hidden="true" />
                    <input
                      id="school-choice"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={schoolMenuOpen}
                      aria-controls="school-choice-list"
                      aria-activedescendant={schoolMenuOpen && activeSchoolIndex >= 0 ? `school-option-${activeSchoolIndex}` : undefined}
                      value={schoolSearch}
                      onFocus={() => setSchoolMenuOpen(true)}
                      onKeyDown={handleSchoolKeyDown}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSchoolSearch(value);
                        setActiveSchoolIndex(-1);
                        setSchoolMenuOpen(true);
                        if (selectedSchool && selectedSchool.name !== value) setSelectedSchoolId("");
                        if (selectedSchoolId === "other") setSelectedSchoolId("");
                      }}
                      placeholder="Type or choose a school"
                      autoComplete="off"
                      required
                    />
                    <button type="button" aria-label={schoolMenuOpen ? "Close school list" : "Open school list"} onMouseDown={(event) => event.preventDefault()} onClick={() => setSchoolMenuOpen((open) => !open)}>
                      <ChevronDown size={15} />
                    </button>
                  </div>
                  {schoolMenuOpen && <div className="school-combobox-list" id="school-choice-list" role="listbox" aria-label="Participating schools">
                    {visibleSchools.map((school, index) => <button
                      id={`school-option-${index}`}
                      key={school.id}
                      type="button"
                      role="option"
                      aria-selected={selectedSchoolId === school.id}
                      className={activeSchoolIndex === index ? "highlighted" : ""}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActiveSchoolIndex(index)}
                      onClick={() => chooseSchool(school.id)}
                    >
                      <span>{school.name}{school.nesa_code ? ` · ${school.nesa_code}` : ""}</span>
                      {(school.is_registered || school.is_pending) && <small>{school.is_registered ? "Already registered" : "Awaiting approval"}</small>}
                    </button>)}
                    {!visibleSchools.length && <p className="school-combobox-empty">No participating schools match that search.</p>}
                    <button
                      id={`school-option-${visibleSchools.length}`}
                      type="button"
                      role="option"
                      aria-selected={selectedSchoolId === "other"}
                      className={activeSchoolIndex === visibleSchools.length ? "highlighted" : ""}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActiveSchoolIndex(visibleSchools.length)}
                      onClick={() => chooseSchool("other")}
                    >
                      <span>Other / not listed</span><small>Ask GWIZA to add your school</small>
                    </button>
                  </div>}
                </div>
                {selectedSchool?.is_registered && <p className="school-registration-note">This school already has an account. Sign in with the registered school email, or contact GWIZA if you need help.</p>}
                {selectedSchool?.is_pending && <p className="school-registration-note">This school already has a request awaiting the GWIZA administrator's review. Contact GWIZA if you need help.</p>}
                {selectedSchoolId === "other" && <p className="school-registration-note">GWIZA is currently onboarding the participating schools listed here. Please contact the GWIZA team to request that another school be added.</p>}
              </>
            )}
            <label>Email address<input type="email" autoComplete="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="you@example.com" required /></label>
            <label>Password<div className="password-wrap"><input type={showPassword ? "text" : "password"} autoComplete={mode === "signin" ? "current-password" : "new-password"} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="At least 8 characters" minLength={8} required /><button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
            <button type="submit" className="primary-button auth-submit" disabled={formBusy || (mode === "signup" && (selectedSchool?.is_registered || selectedSchool?.is_pending))}>
              {formBusy ? "One moment…" : mode === "signin" ? "Sign in to your space" : "Request school access"} <ArrowRight size={17} />
            </button>
          </form>
          {(formMessage || notice) && <div className={`form-message ${formMessage.includes("ready") || formMessage.includes("submitted") ? "success" : ""}`} role="status">{formMessage || notice}</div>}
          {!isSupabaseConfigured && <div className="setup-notice"><CircleHelp size={15} /> Add Supabase URL and anon key to <code>.env.local</code> to enable accounts and shared data.</div>}
          {mode === "signin" && <p className="account-access-note">{signInAudience === "student" ? "Student accounts are created by participating schools." : signInAudience === "school" ? "The GWIZA administrator reviews school access requests. No email code is used." : "Psychologist and administrator accounts are provisioned by the GWIZA administrator."}</p>}
          <p className="privacy-foot">Your story matters. Share only what feels right.</p>
        </div>
      </section>
    </main>
  );
}

function InstallGuide({
  kind, androidUrl, installAvailable, message, language, onToggleLanguage, onBack, onInstall,
}: {
  kind: "phone" | "desktop";
  androidUrl: string | undefined;
  installAvailable: boolean;
  message: string;
  language: Language;
  onToggleLanguage: () => void;
  onBack: () => void;
  onInstall: () => void;
}) {
  const isPhone = kind === "phone";
  const steps = isPhone
    ? ["Download the latest GWIZA APK.", "Open the file and allow this source if Android asks.", "Tap Install, then open GWIZA APP."]
    : ["Choose Install GWIZA APP below or open your browser menu.", "Confirm Install in Chrome or Edge.", "Pin GWIZA APP to your taskbar or dock."];

  return (
    <div className={`install-guide-page ${isPhone ? "phone-guide" : "desktop-guide"}`}>
      <header className="guide-topbar">
        <button className="guide-back" onClick={onBack}><ArrowLeft size={15} /> Back</button>
        <span className="guide-brand"><img src="/gwiza-logo.png" alt="" /> GWIZA APP</span>
        <LanguageToggle language={language} onToggle={onToggleLanguage} />
      </header>
      <div className="guide-main">
        <div className={`guide-device ${isPhone ? "phone-device" : "desktop-device"}`} aria-hidden="true">
          <div className="device-screen">
            <div className="device-topline"><span /><span /></div>
            <div className="device-app-icon"><img src="/gwiza-logo.png" alt="" /></div>
            <b>GWIZA APP</b>
            <small>A space to share</small>
            <div className="device-status"><span /> Ready when you are</div>
          </div>
          <span className="device-flame flame-one"><Flame size={24} /></span>
          <span className="device-flame flame-two"><Flame size={18} /></span>
        </div>
        <div className="guide-copy">
          <span className="guide-kicker">{isPhone ? "ANDROID · PRIVATE SUPPORT IN YOUR POCKET" : "DESKTOP · YOUR SPACE, ONE CLICK AWAY"}</span>
          <h1>{isPhone ? <>A little space,<br /><span>wherever you are.</span></> : <>Make room for<br /><span>what matters.</span></>}</h1>
          <p>{isPhone ? "Install the GWIZA Android app for a focused, phone-first way to check in and connect." : "Install GWIZA APP as a desktop app. It opens in its own window and stays connected to the latest web experience."}</p>
          {isPhone
            ? androidUrl
              ? <a className="guide-primary" href={androidUrl} download><ArrowDownToLine size={17} /> Download the Android APK</a>
              : <div className="guide-unavailable"><CircleHelp size={16} /><span>The APK release link is not configured yet. Once the release is published, this button will download it.</span></div>
            : <button className="guide-primary" onClick={onInstall}><Download size={17} /> {installAvailable ? "Install GWIZA APP" : "Show browser install steps"}</button>}
          {message && <p className="guide-message" role="status">{message}</p>}
          <p className="guide-note"><ShieldCheck size={14} /> Install only releases published by GWIZA APP.</p>
        </div>
      </div>
      <div className="guide-steps">
        {steps.map((step, index) => <div className="guide-step" key={step}><span>0{index + 1}</span><p>{step}</p></div>)}
      </div>
    </div>
  );
}

function Workspace({
  session, profile, dark, language, onToggleLanguage, onToggleTheme, onNotice, notice,
}: {
  session: Session;
  profile: Profile;
  dark: boolean;
  language: Language;
  onToggleLanguage: () => void;
  onToggleTheme: () => void;
  onNotice: (message: string) => void;
  notice: string;
}) {
  const [view, setView] = useState<View>(() => profile.role === "school" ? "school" : profile.role === "psychologist" ? "psychologist" : profile.role === "admin" ? "admin" : "home");
  const [mobileNav, setMobileNav] = useState(false);
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [people, setPeople] = useState<Profile[]>([]);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const channel = supabase!.channel("gwiza-community-presence", { config: { presence: { key: profile.id } } });
    channel.on("presence", { event: "sync" }, () => {
      setOnlineIds(new Set(Object.keys(channel.presenceState())));
    }).subscribe((status) => {
      if (status === "SUBSCRIBED") {
        void channel.track({ display_name: profile.display_name }).then((result) => {
          if (result !== "ok") onNotice("Community presence is unavailable right now.");
        });
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        onNotice("Community presence is unavailable right now.");
      }
    });
    return () => { void supabase!.removeChannel(channel); };
  }, [profile.id, profile.display_name, onNotice]);

  const refresh = useCallback(async (showLoading = false) => {
    if (!supabase) return;
    if (showLoading) setLoading(true);
    try {
      const { data: memberships, error: memberError } = await supabase.from("conversation_members").select("conversation_id,display_name").eq("user_id", profile.id);
      if (memberError) onNotice(memberError.message);
      const ids = (memberships ?? []).map((item) => item.conversation_id as string);
      if (ids.length) {
        const { data, error } = await supabase.from("conversations").select("*").in("id", ids).order("created_at", { ascending: false });
        if (error) onNotice(error.message);
        const partnerNames = new Map((memberships ?? []).map((item) => [item.conversation_id as string, item.display_name as string | null]));
        setConversations(((data ?? []) as Conversation[]).map((conversation) => conversation.kind === "direct"
          ? { ...conversation, title: partnerNames.get(conversation.id) ?? conversation.title }
          : conversation));
      } else setConversations([]);
      if (view === "home") {
        const { data, error } = await supabase.from("profiles").select("id,display_name,role,school,avatar_url").eq("role", "psychologist").neq("id", profile.id).order("display_name").limit(32);
        if (error) onNotice(error.message);
        setPeople((data ?? []) as Profile[]);
      } else if (view === "people" || view === "chats") {
        const [professionalResult, memberResult] = await Promise.all([
          supabase.from("profiles").select("id,display_name,role,school,avatar_url,created_at").eq("role", "psychologist").neq("id", profile.id).order("display_name").limit(32),
          supabase.from("profiles").select("id,display_name,role,school,avatar_url,created_at").neq("role", "psychologist").neq("id", profile.id).order("display_name").limit(80),
        ]);
        if (professionalResult.error) onNotice(professionalResult.error.message);
        if (memberResult.error) onNotice(memberResult.error.message);
        setPeople([...(professionalResult.data ?? []), ...(memberResult.data ?? [])] as Profile[]);
      }
    } catch (error) {
      onNotice(`Workspace data could not be refreshed: ${getErrorMessage(error)}`);
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [onNotice, profile.id, view]);

  useEffect(() => { void refresh(true); }, [refresh]);

  useEffect(() => {
    let active = true;
    let refreshTimeout = 0;
    const scheduleRefresh = () => {
      window.clearTimeout(refreshTimeout);
      refreshTimeout = window.setTimeout(() => {
        if (active) void refresh();
      }, 180);
    };
    const channel = supabase!.channel(`workspace-data-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, scheduleRefresh)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "conversation_members", filter: `user_id=eq.${profile.id}`,
      }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, scheduleRefresh)
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          onNotice("Live community updates are temporarily unavailable; this view will keep checking.");
        }
      });
    const fallbackTimer = window.setInterval(() => { if (active) void refresh(); }, 45000);
    return () => {
      active = false;
      window.clearTimeout(refreshTimeout);
      window.clearInterval(fallbackTimer);
      void supabase!.removeChannel(channel);
    };
  }, [onNotice, profile.id, refresh]);

  const signOut = async () => {
    const { error } = await supabase!.auth.signOut();
    if (error) onNotice(error.message);
  };

  const openPerson = useCallback(async (person: Profile) => {
    const { data, error } = await supabase!.rpc("open_direct_conversation", { other_user: person.id });
    if (error) { onNotice(error.message); return; }
    const conversation = { id: data as string, kind: "direct", title: person.display_name, created_at: new Date().toISOString() } as Conversation;
    setView("chats");
    setActiveConversation(conversation);
  }, [onNotice]);

  const homeView: View = profile.role === "school" ? "school" : profile.role === "psychologist" ? "psychologist" : profile.role === "admin" ? "admin" : "home";
  const nav: { key: View; label: string; icon: typeof MessageCircle }[] = profile.role === "school"
    ? [{ key: "school", label: "School overview", icon: LayoutDashboard }, { key: "chats", label: "Anonymous school chat", icon: MessageCircle }]
    : profile.role === "psychologist"
      ? [{ key: "psychologist", label: "Care workspace", icon: LayoutDashboard }, { key: "chats", label: "Messages", icon: MessageCircle }]
      : profile.role === "admin"
        ? [{ key: "admin", label: "System overview", icon: LayoutDashboard }, { key: "chats", label: "Messages", icon: MessageCircle }]
        : [
        { key: "home", label: "Home", icon: LayoutDashboard },
        { key: "chats", label: "Messages", icon: MessageCircle },
        { key: "people", label: "Community", icon: Users },
        { key: "appointments", label: "Book a session", icon: CalendarDays },
        { key: "checkin", label: "Daily check-in", icon: Heart },
        { key: "journal", label: "My journal", icon: BookHeart },
      ];
  const sectionLabel = nav.find((item) => item.key === view)?.label
    ?? (view === "admin" ? "Admin portal" : "Profile & settings");

  return (
    <div className="app-shell" data-view={view}>
      <div className="app-background-art" aria-hidden="true">
        <span className="background-orbit" />
        <span className="background-mesh" />
        <span className="background-node-field" />
      </div>
      <header className="mobile-header">
        <button className="icon-button" onClick={() => setMobileNav(!mobileNav)} aria-label="Open menu"><Menu size={19} /></button>
        <button className="mobile-brand" onClick={() => { setView(homeView); setActiveConversation(null); setMobileNav(false); }} aria-label="Return to home"><img src="/gwiza-logo.png" alt="" /> GWIZA APP</button>
        <LanguageToggle language={language} onToggle={onToggleLanguage} />
        <button className="icon-button" onClick={onToggleTheme} aria-label="Toggle theme">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
      </header>
      <aside className={`sidebar ${mobileNav ? "nav-open" : ""}`}>
        <div className="sidebar-brand">
          <button className="sidebar-home" onClick={() => { setView(homeView); setActiveConversation(null); setMobileNav(false); }} aria-label="Return to home">
            <img src="/gwiza-logo.png" alt="" /><span>gwiza app<span className="brand-dot">.</span></span>
          </button>
          {(profile.role !== "admin" || view === "chats") && <LanguageToggle language={language} onToggle={onToggleLanguage} />}
          <button className="icon-button sidebar-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><X size={16} /></button>
        </div>
        <div className="sidebar-community"><span className="community-dot" /> GWIZA COMMUNITY</div>
        <div className="side-nav">
          <span className="nav-caption">YOUR SPACE</span>
          {nav.map(({ key, label, icon: Icon }) => (
            <button key={key} className={`nav-item nav-${key} ${view === key ? "active" : ""}`} onClick={() => { setView(key); setActiveConversation(null); setMobileNav(false); }}>
              <Icon size={17} /><span>{label}</span>{key === "checkin" && <span className="nav-new">TODAY</span>}
            </button>
          ))}
        </div>
        <div className="sidebar-lower">
          <div className="sidebar-help"><Heart size={16} /><span><b>Need a moment?</b><small>Your pace is the right pace.</small></span></div>
          <button className="nav-item nav-settings" onClick={() => { setView("settings"); setActiveConversation(null); }}><Settings size={17} /><span>Profile & settings</span></button>
          <button className="nav-item theme-nav" onClick={onToggleTheme} aria-label={`Switch to ${dark ? "light" : "dark"} theme`}>
            {dark ? <Sun size={17} /> : <Moon size={17} />}
            <span>Appearance</span><small>{dark ? "Dark" : "Light"}</small>
          </button>
          <div className="profile-card">
            <div className="avatar avatar-small">{profile.avatar_url ? <img src={profile.avatar_url} alt="" /> : initials(profile.display_name)}</div>
            <div className="profile-mini"><b>{profile.display_name}</b><small>{roleLabel(profile.role)}</small></div>
            <button className="icon-button logout-button" onClick={() => void signOut()} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button>
          </div>
        </div>
      </aside>
      {mobileNav && <button className="mobile-scrim" onClick={() => setMobileNav(false)} aria-label="Close navigation" />}
      <main className="workspace-main">
        {view !== "chats" && <header className="workspace-topbar">
          <div className="workspace-topbar-context">
            <span className="topbar-kicker"><span className="community-dot" /> GWIZA COMMUNITY</span>
            <strong>{sectionLabel}</strong>
          </div>
          <div className="topbar-actions">
            <span className="topbar-date"><CalendarDays size={14} />{new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date())}</span>
            <button className="topbar-icon" onClick={onToggleTheme} aria-label={`Switch to ${dark ? "light" : "dark"} theme`}>{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
            {profile.role !== "admin" && <LanguageToggle language={language} onToggle={onToggleLanguage} />}
            <button className="topbar-icon" onClick={() => { setView("settings"); setActiveConversation(null); }} aria-label="Open profile and settings"><Settings size={16} /></button>
            <button className="topbar-profile" onClick={() => { setView("settings"); setActiveConversation(null); }} aria-label="Open your profile settings">
              <span className="avatar avatar-small">{profile.avatar_url ? <img src={profile.avatar_url} alt="" /> : initials(profile.display_name)}</span>
              <span className="topbar-profile-details"><b>{profile.display_name}</b><small>{roleLabel(profile.role)}</small></span>
            </button>
          </div>
        </header>}
        {notice && <div className="notice-banner" role="status">{notice}<button className="icon-button" onClick={() => onNotice("")} aria-label="Dismiss"><X size={14} /></button></div>}
        {view === "home" && profile.role === "student" && <HomeDashboard profile={profile} professionals={people.filter((person) => person.role === "psychologist")} onlineIds={onlineIds} onNavigate={setView} onOpenProfessional={openPerson} />}
        {view === "chats" && <Messages profile={profile} conversations={conversations} people={people} onlineIds={onlineIds} loading={loading} active={activeConversation} setActive={setActiveConversation} refresh={refresh} onNotice={onNotice} onOpenPerson={openPerson} />}
        {view === "people" && profile.role === "student" && <Community people={people} onlineIds={onlineIds} onOpen={openPerson} />}
        {view === "checkin" && profile.role === "student" && <CheckIn profile={profile} />}
        {view === "journal" && profile.role === "student" && <Journal profile={profile} />}
        {view === "settings" && <SettingsPage profile={profile} session={session} />}
        {view === "admin" && profile.role === "admin" && <AdminPortal language={language} onToggleLanguage={onToggleLanguage} />}
        {view === "school" && profile.role === "school" && <SchoolPortal profile={profile} onNotice={onNotice} />}
        {view === "psychologist" && profile.role === "psychologist" && <PsychologistPortal profile={profile} onNotice={onNotice} onOpenStudent={openPerson} />}
        {view === "appointments" && profile.role === "student" && <AppointmentsPortal profile={profile} onNotice={onNotice} />}
      </main>
    </div>
  );
}

const reflectionQuestions = [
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
const reflectionOptions = ["Not today", "A little", "Some of the time", "Most of the time"];

function normalizeReflectionAnswers(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key, answer]) =>
    /^\d+$/.test(key) && Number(key) < reflectionQuestions.length
      && Number.isInteger(answer) && Number(answer) >= 0 && Number(answer) < reflectionOptions.length));
}

function localDateString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

type DashboardCheckin = { score: number; created_at: string };

type SchoolMetrics = Record<string, number>;

function authenticatedFetch(path: string, body: Record<string, unknown>) {
  return supabase!.auth.getSession().then(({ data, error }) => {
    if (error) throw error;
    if (!data.session?.access_token) throw new Error("Sign in again before continuing.");
    return fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify(body),
    });
  });
}

function SchoolPortal({ profile, onNotice }: { profile: Profile; onNotice: (message: string) => void }) {
  const [students, setStudents] = useState<Profile[]>([]);
  const [metrics, setMetrics] = useState<SchoolMetrics>({});
  const [moods, setMoods] = useState<{ score: number; response_count: number | null }[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);

  const load = useCallback(async () => {
    if (!profile.school_id) return;
    const [studentResult, metricsResult, moodResult] = await Promise.all([
      supabase!.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").eq("school_id", profile.school_id).eq("role", "student").order("display_name"),
      supabase!.rpc("school_dashboard_metrics", { days_back: 30 }),
      supabase!.rpc("school_mood_distribution", { days_back: 30 }),
    ]);
    if (studentResult.error) onNotice(`Student roster could not be loaded: ${studentResult.error.message}`);
    else setStudents((studentResult.data ?? []) as Profile[]);
    if (metricsResult.error) onNotice(`School analytics could not be loaded: ${metricsResult.error.message}`);
    else setMetrics(Object.fromEntries((metricsResult.data ?? []).map((item: { metric: string; value: number }) => [item.metric, Number(item.value)])));
    if (moodResult.error) onNotice(`Anonymous mood summary could not be loaded: ${moodResult.error.message}`);
    else setMoods((moodResult.data ?? []) as typeof moods);
  }, [onNotice, profile.school_id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let active = true;
    const channel = supabase!.channel(`school-dashboard-${profile.school_id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: `school_id=eq.${profile.school_id}` }, () => { if (active) void load(); })
      .subscribe();
    const fallback = window.setInterval(() => { if (active) void load(); }, 30000);
    return () => { active = false; window.clearInterval(fallback); void supabase!.removeChannel(channel); };
  }, [load, profile.school_id]);
  const filtered = students.filter((student) => `${student.display_name} ${student.school ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const moodTotal = moods.reduce((total, item) => total + (item.response_count ?? 0), 0);

  async function createStudent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await authenticatedFetch("/api/school/create-student", { displayName: name.trim(), email: email.trim(), password });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "The student account could not be created.");
      setName(""); setEmail(""); setPassword("");
      onNotice("Student account created. Share the email and temporary password with the student privately.");
      await load();
    } catch (error) {
      onNotice(`Student account creation failed: ${getErrorMessage(error)}`);
    } finally { setBusy(false); }
  }

  async function deleteStudent(student: Profile) {
    setBusy(true);
    try {
      const response = await authenticatedFetch("/api/school/delete-student", { userId: student.id });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "The student account could not be deleted.");
      onNotice(`${student.display_name}'s account and associated data were permanently deleted.`);
      await load();
    } catch (error) {
      onNotice(`Student deletion failed: ${getErrorMessage(error)}`);
    } finally { setBusy(false); }
  }

  const colors = ["#2583d8", "#33ae83", "#aa72df", "#ec9c42", "#e36c83"];
  return <section className="content-page school-page">
    <div className="page-heading"><div><span className="eyebrow"><ShieldCheck size={13} /> PARTICIPATING SCHOOL</span><h1>{profile.school || "School overview"}<span className="heading-period">.</span></h1><p>Student wellbeing and account management.</p></div><button className="soft-button print-button" onClick={() => window.print()}><FileDown size={15} /> Print report</button></div>
    <div className="school-metrics">
      <article><span>STUDENTS</span><b>{students.length}</b><small>Active student accounts</small></article>
      <article><span>CHECK-INS</span><b>{metrics.checkins ?? 0}</b><small>Past 30 days</small></article>
      <article><span>CARE REQUESTS</span><b>{metrics.appointments ?? 0}</b><small>Requested or completed</small></article>
      <article><span>DAILY REFLECTIONS</span><b>{metrics.reflections ?? 0}</b><small>Past 30 days</small></article>
    </div>
    <div className="school-dashboard-grid">
      <section className="admin-card school-chart-card"><div className="admin-card-heading"><div><span className="eyebrow">ANONYMOUS · LAST 30 DAYS</span><h2>Student mood check-ins</h2></div><div className="settings-icon"><Activity size={17} /></div></div>
        <p>Small groups are hidden to protect student privacy. This is a self-reported mood pulse, not a clinical measure.</p>
        <div className="school-mood-chart" aria-label="Aggregated school mood check-ins">
          {moods.map((item, index) => <div className="school-mood-column" key={item.score}><div className="school-mood-track"><span style={{ height: `${item.response_count ? Math.max(8, item.response_count / Math.max(moodTotal, 1) * 100) : 0}%`, background: colors[index] }} /></div><b>{item.response_count ?? "—"}</b><small>{["Heavy", "Low", "In-between", "Pretty good", "Good"][index]}</small></div>)}
        </div>
        <div className="report-disclaimer"><ShieldCheck size={14} /> Individual reflections, check-ins, notes, and student-level results are never displayed here.</div>
      </section>
      <section className="admin-card school-create-card"><div className="admin-card-heading"><div><span className="eyebrow">ACCOUNT MANAGEMENT</span><h2>Add a student</h2></div><div className="settings-icon"><Plus size={17} /></div></div>
        <p>Create a student account using their name, email and a temporary password. Give the login details to them privately.</p>
        <form className="invite-form" onSubmit={(event) => void createStudent(event)}>
          <label>Student full name<input value={name} onChange={(event) => setName(event.target.value)} required maxLength={70} /></label>
          <label>Student email<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label>Temporary password<input value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} maxLength={256} required /></label>
          <small>Use a unique temporary password of at least 8 characters. Students can change it in settings.</small>
          <button className="primary-button" disabled={busy}>{busy ? "Creating…" : "Create student account"} <Plus size={15} /></button>
        </form>
      </section>
    </div>
    <section className="admin-card member-admin"><div className="admin-card-heading"><div><span className="eyebrow">YOUR SCHOOL</span><h2>Student accounts</h2></div><span className="members-count">{students.length} students</span></div>
      <label className="member-search">Search students<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Student name" /></label>
      <div className="member-table">{filtered.map((student) => <div className="member-table-row" key={student.id}><span className="avatar avatar-mini">{initials(student.display_name)}</span><div><b data-no-translate>{student.display_name}</b><small data-no-translate>{student.school || profile.school}</small></div><button className="soft-button danger-action member-delete" disabled={busy} onClick={() => setConfirmation({ title: "Permanently delete this student?", message: `${student.display_name}'s login, journal, check-ins, reflections and messages will be permanently deleted.`, confirmLabel: "Delete permanently", onConfirm: () => void deleteStudent(student) })}><Trash2 size={12} /> Delete</button></div>)}{!filtered.length && <p className="member-more">No student accounts match this search.</p>}</div>
    </section>
    <AdminGroupManager profiles={students} onNotice={onNotice} />
    <p className="admin-footnote"><MessageCircle size={13} /> Each student is automatically added to this school's anonymous student chat. Members appear there under anonymous aliases.</p>
    <ConfirmationDialog request={confirmation} onClose={() => setConfirmation(null)} />
  </section>;
}

type CareAppointment = {
  id: string;
  slot_id: string;
  student_id: string;
  psychologist_id: string;
  status: "requested" | "confirmed" | "declined" | "cancelled" | "completed";
  student_message: string | null;
  meeting_url: string | null;
  conversation_id: string | null;
  created_at: string;
};
type AvailabilitySlot = { id: string; psychologist_id: string; starts_at: string; ends_at: string; is_open: boolean };
type PaymentRecord = { id: string; period_start: string; period_end: string; amount: number; currency: string; status: string };

function formatSessionDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function PsychologistPortal({ profile, onNotice, onOpenStudent }: {
  profile: Profile;
  onNotice: (message: string) => void;
  onOpenStudent: (person: Profile) => void;
}) {
  const [appointments, setAppointments] = useState<CareAppointment[]>([]);
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [students, setStudents] = useState<Map<string, Profile>>(new Map());
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [startTime, setStartTime] = useState("");
  const [duration, setDuration] = useState("30");
  const [meetingLinks, setMeetingLinks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [appointmentResult, slotResult, paymentResult] = await Promise.all([
      supabase!.from("care_appointments").select("id,slot_id,student_id,psychologist_id,status,student_message,meeting_url,conversation_id,created_at").eq("psychologist_id", profile.id).order("created_at", { ascending: false }).limit(100),
      supabase!.from("psychologist_availability").select("id,psychologist_id,starts_at,ends_at,is_open").eq("psychologist_id", profile.id).gt("starts_at", new Date().toISOString()).order("starts_at").limit(100),
      supabase!.from("psychologist_payments").select("id,period_start,period_end,amount,currency,status").eq("psychologist_id", profile.id).order("period_start", { ascending: false }).limit(12),
    ]);
    if (appointmentResult.error) onNotice(`Session requests could not be loaded: ${appointmentResult.error.message}`);
    else {
      const rows = (appointmentResult.data ?? []) as CareAppointment[];
      setAppointments(rows);
      const studentIds = [...new Set(rows.map((item) => item.student_id))];
      if (studentIds.length) {
        const { data, error } = await supabase!.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").in("id", studentIds);
        if (error) onNotice(`Student details could not be loaded: ${error.message}`);
        else setStudents(new Map(((data ?? []) as Profile[]).map((student) => [student.id, student])));
      } else setStudents(new Map());
    }
    if (slotResult.error) onNotice(`Availability could not be loaded: ${slotResult.error.message}`);
    else setSlots((slotResult.data ?? []) as AvailabilitySlot[]);
    if (paymentResult.error) onNotice(`Payment history could not be loaded: ${paymentResult.error.message}`);
    else setPayments((paymentResult.data ?? []) as PaymentRecord[]);
  }, [onNotice, profile.id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let active = true;
    const channel = supabase!.channel(`psychologist-care-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "care_appointments", filter: `psychologist_id=eq.${profile.id}` }, () => { if (active) void load(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "psychologist_availability", filter: `psychologist_id=eq.${profile.id}` }, () => { if (active) void load(); })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) onNotice("Live appointment updates are temporarily unavailable; the workspace will keep checking.");
      });
    const fallback = window.setInterval(() => { if (active) void load(); }, 30000);
    return () => { active = false; window.clearInterval(fallback); void supabase!.removeChannel(channel); };
  }, [load, onNotice, profile.id]);
  const requests = appointments.filter((item) => item.status === "requested");
  const completed = appointments.filter((item) => item.status === "completed").length;
  const confirmed = appointments.filter((item) => item.status === "confirmed").length;

  async function addSlot(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const start = new Date(startTime);
    const end = new Date(start.getTime() + Number(duration) * 60_000);
    if (!Number.isFinite(start.getTime()) || start <= new Date()) {
      onNotice("Choose a future time for this availability slot.");
      return;
    }
    setBusy(true);
    const { error } = await supabase!.from("psychologist_availability").insert({
      psychologist_id: profile.id, starts_at: start.toISOString(), ends_at: end.toISOString(), is_open: true,
    });
    if (error) onNotice(`Availability could not be saved: ${error.message}`);
    else { setStartTime(""); onNotice("New session availability is published for students."); await load(); }
    setBusy(false);
  }

  async function updateAppointment(item: CareAppointment, status: CareAppointment["status"]) {
    setBusy(true);
    const link = meetingLinks[item.id]?.trim() || item.meeting_url;
    if (link) {
      try {
        const parsed = new URL(link);
        if (parsed.protocol !== "https:") throw new Error();
      } catch {
        onNotice("Enter a full HTTPS Google Meet or video-call link.");
        setBusy(false);
        return;
      }
    }
    const { error } = await supabase!.from("care_appointments").update({ status, meeting_url: link }).eq("id", item.id);
    if (error) onNotice(`Session request could not be updated: ${error.message}`);
    else { onNotice(`Session request ${status}.`); await load(); }
    setBusy(false);
  }

  async function closeSlot(slot: AvailabilitySlot) {
    setBusy(true);
    const { error } = await supabase!.from("psychologist_availability").update({ is_open: false }).eq("id", slot.id);
    if (error) onNotice(`Availability could not be removed: ${error.message}`);
    else await load();
    setBusy(false);
  }

  const activeCount = Math.max(requests.length + confirmed + completed, 1);
  return <section className="content-page psychologist-page">
    <div className="page-heading"><div><span className="eyebrow"><ShieldCheck size={13} /> VERIFIED PSYCHOLOGIST</span><h1>Your care workspace<span className="heading-period">.</span></h1><p>Manage session requests, publish availability and review your practice activity.</p></div></div>
    <div className="school-metrics psych-metrics">
      <article><span>NEW REQUESTS</span><b>{requests.length}</b><small>Awaiting your response</small></article>
      <article><span>UPCOMING SESSIONS</span><b>{confirmed}</b><small>Confirmed appointments</small></article>
      <article><span>SESSIONS COMPLETED</span><b>{completed}</b><small>Recorded in GWIZA</small></article>
      <article><span>OPEN TIME SLOTS</span><b>{slots.filter((slot) => slot.is_open).length}</b><small>Available for booking</small></article>
    </div>
    <div className="school-dashboard-grid">
      <section className="admin-card"><div className="admin-card-heading"><div><span className="eyebrow">SCHEDULE</span><h2>Publish availability</h2></div><div className="settings-icon"><CalendarDays size={17} /></div></div>
        <p>Set a date and time students can request. Times are shown in your local timezone.</p>
        <form className="invite-form" onSubmit={(event) => void addSlot(event)}>
          <label>Start time<input type="datetime-local" value={startTime} onChange={(event) => setStartTime(event.target.value)} required /></label>
          <label>Session length<select value={duration} onChange={(event) => setDuration(event.target.value)}><option value="30">30 minutes</option><option value="45">45 minutes</option><option value="60">60 minutes</option></select></label>
          <button className="primary-button" disabled={busy}>Publish time slot <Plus size={15} /></button>
        </form>
        <div className="psych-slot-list">{slots.map((slot) => <div className="invite-row" key={slot.id}><div><b>{formatSessionDate(slot.starts_at)}</b><small>{Math.round((new Date(slot.ends_at).getTime() - new Date(slot.starts_at).getTime()) / 60_000)} minutes · {slot.is_open ? "Open" : "Closed"}</small></div>{slot.is_open && <button className="soft-button danger-action" disabled={busy} onClick={() => void closeSlot(slot)}>Remove</button>}</div>)}{!slots.length && <div className="subtle-empty">No future availability published yet.</div>}</div>
      </section>
      <section className="admin-card"><div className="admin-card-heading"><div><span className="eyebrow">PRACTICE ANALYTICS</span><h2>Session activity</h2></div><div className="settings-icon"><Activity size={17} /></div></div>
        <div className="psych-horizontal-chart">
          {[["Requests", requests.length, "#e29c3e"], ["Confirmed", confirmed, "#328dd3"], ["Completed", completed, "#39ae7d"]].map(([label, value, color]) => <div className="psych-chart-row" key={label as string}><span>{label}</span><div><i style={{ width: `${Number(value) / activeCount * 100}%`, background: color as string }} /></div><b>{value}</b></div>)}
        </div>
        <p className="chart-footnote">Shows recorded appointments in GWIZA only. Discuss any workload or wellbeing concerns with your supervisor.</p>
        <div className="psych-payments"><span className="eyebrow">RECENT MONTHLY PAYMENTS</span>{payments.slice(0, 4).map((payment) => <div className="psych-payment-row" key={payment.id}><div><b>{new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(new Date(`${payment.period_start}T00:00:00`))}</b><small>{payment.status === "paid" ? "Paid" : payment.status === "on_hold" ? "On hold" : "Pending"}</small></div><strong>{payment.currency} {Number(payment.amount).toLocaleString()}</strong></div>)}{!payments.length && <p className="subtle-empty">Your payment records will appear here after the administrator adds them.</p>}</div>
      </section>
    </div>
    <section className="admin-card psych-requests"><div className="admin-card-heading"><div><span className="eyebrow">STUDENT CARE</span><h2>Session requests</h2></div><span className="members-count">{requests.length} new</span></div>
      {appointments.map((item) => {
        const slot = slots.find((value) => value.id === item.slot_id);
        const student = students.get(item.student_id);
        return <article className="psych-request-row" key={item.id}>
          <div className="psych-request-copy"><span className={`appointment-status status-${item.status}`}>{item.status}</span><h3 data-no-translate>{student?.display_name || "Student"}</h3><span>{slot ? formatSessionDate(slot.starts_at) : "Scheduled session"}</span>{item.student_message && <p data-no-translate>{item.student_message}</p>}</div>
          <div className="psych-request-actions">
            {item.conversation_id && student && <button className="soft-button" onClick={() => onOpenStudent(student)}><MessageCircle size={13} /> Chat</button>}
            {(item.status === "requested" || item.status === "confirmed") && <input type="url" aria-label="Google Meet or video call link" placeholder="Google Meet link (optional)" value={meetingLinks[item.id] ?? item.meeting_url ?? ""} onChange={(event) => setMeetingLinks((current) => ({ ...current, [item.id]: event.target.value }))} />}
            {item.status === "requested" && <><button className="primary-button" disabled={busy} onClick={() => void updateAppointment(item, "confirmed")}>Accept</button><button className="soft-button danger-action" disabled={busy} onClick={() => void updateAppointment(item, "declined")}>Decline</button></>}
            {item.status === "confirmed" && <button className="soft-button" disabled={busy} onClick={() => void updateAppointment(item, "completed")}>Mark complete</button>}
          </div>
        </article>;
      })}
      {!appointments.length && <div className="subtle-empty">No session requests yet. Publish availability so students can book a time.</div>}
    </section>
    <p className="admin-footnote"><ShieldCheck size={13} /> Google Meet is opened through a secure link you provide. Automatic Google Calendar/Meet account integration requires a separate Google OAuth setup and is not enabled by this version.</p>
  </section>;
}

function AppointmentsPortal({ profile, onNotice }: { profile: Profile; onNotice: (message: string) => void }) {
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [psychologists, setPsychologists] = useState<Map<string, Profile>>(new Map());
  const [appointments, setAppointments] = useState<CareAppointment[]>([]);
  const [messageBySlot, setMessageBySlot] = useState<Record<string, string>>({});
  const [busySlot, setBusySlot] = useState("");

  const load = useCallback(async () => {
    const [slotResult, appointmentResult] = await Promise.all([
      supabase!.from("psychologist_availability").select("id,psychologist_id,starts_at,ends_at,is_open").eq("is_open", true).gt("starts_at", new Date().toISOString()).order("starts_at").limit(100),
      supabase!.from("care_appointments").select("id,slot_id,student_id,psychologist_id,status,student_message,meeting_url,conversation_id,created_at").eq("student_id", profile.id).order("created_at", { ascending: false }).limit(50),
    ]);
    if (slotResult.error) onNotice(`Available session times could not be loaded: ${slotResult.error.message}`);
    else {
      const rows = (slotResult.data ?? []) as AvailabilitySlot[];
      setSlots(rows);
      const ids = [...new Set(rows.map((slot) => slot.psychologist_id))];
      if (ids.length) {
        const { data, error } = await supabase!.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").in("id", ids);
        if (error) onNotice(`Psychologist details could not be loaded: ${error.message}`);
        else setPsychologists(new Map(((data ?? []) as Profile[]).map((person) => [person.id, person])));
      } else setPsychologists(new Map());
    }
    if (appointmentResult.error) onNotice(`Your appointments could not be loaded: ${appointmentResult.error.message}`);
    else setAppointments((appointmentResult.data ?? []) as CareAppointment[]);
  }, [onNotice, profile.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let active = true;
    const channel = supabase!.channel(`student-appointments-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "care_appointments", filter: `student_id=eq.${profile.id}` }, () => { if (active) void load(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "psychologist_availability" }, () => { if (active) void load(); })
      .subscribe();
    const fallback = window.setInterval(() => { if (active) void load(); }, 45000);
    return () => { active = false; window.clearInterval(fallback); void supabase!.removeChannel(channel); };
  }, [load, profile.id]);

  async function book(slot: AvailabilitySlot) {
    setBusySlot(slot.id);
    const { error } = await supabase!.rpc("book_psychologist_session", {
      target_slot_id: slot.id,
      request_message: messageBySlot[slot.id]?.trim() || null,
    });
    if (error) onNotice(`Session request could not be sent: ${error.message}`);
    else { onNotice("Your session request is sent. The psychologist will respond in GWIZA."); setMessageBySlot((current) => ({ ...current, [slot.id]: "" })); await load(); }
    setBusySlot("");
  }

  return <section className="content-page appointments-page">
    <div className="page-heading"><div><span className="eyebrow"><CalendarDays size={13} /> PROFESSIONAL SUPPORT</span><h1>Book a session<span className="heading-period">.</span></h1><p>Choose a time a verified psychologist has made available. Your request is private.</p></div></div>
    <div className="appointments-layout">
      <section className="admin-card"><div className="admin-card-heading"><div><span className="eyebrow">AVAILABLE TIMES</span><h2>Choose a time</h2></div></div>
        <div className="appointment-slots">{slots.map((slot) => {
          const psychologist = psychologists.get(slot.psychologist_id);
          return <article className="appointment-slot" key={slot.id}>
            <div className="appointment-slot-date"><CalendarDays size={17} /><span>{formatSessionDate(slot.starts_at)}</span></div>
            <b data-no-translate>{psychologist?.display_name || "Verified psychologist"}</b><small>{psychologist?.school ? <span data-no-translate>{psychologist.school}</span> : "GWIZA psychologist"} · {Math.round((new Date(slot.ends_at).getTime() - new Date(slot.starts_at).getTime()) / 60_000)} min</small>
            <label>Optional note for the psychologist<textarea value={messageBySlot[slot.id] ?? ""} onChange={(event) => setMessageBySlot((current) => ({ ...current, [slot.id]: event.target.value }))} maxLength={1000} rows={2} placeholder="Share what would help prepare for the session." /></label>
            <button className="primary-button" disabled={busySlot !== ""} onClick={() => void book(slot)}>{busySlot === slot.id ? "Sending request…" : "Request this time"} <ArrowRight size={14} /></button>
          </article>;
        })}{!slots.length && <div className="subtle-empty">No open times are listed at the moment. Check back later or reach out to a trusted adult for support.</div>}</div>
      </section>
      <section className="admin-card"><div className="admin-card-heading"><div><span className="eyebrow">YOUR REQUESTS</span><h2>Session updates</h2></div></div>
        <div className="appointment-history">{appointments.map((item) => {
          const slot = slots.find((value) => value.id === item.slot_id);
          return <article className="appointment-history-row" key={item.id}><div><span className={`appointment-status status-${item.status}`}>{item.status}</span><b>{slot ? formatSessionDate(slot.starts_at) : "Requested time"}</b></div>{item.meeting_url && item.status === "confirmed" && <a className="soft-button" href={item.meeting_url} target="_blank" rel="noreferrer">Open video session <ArrowRight size={13} /></a>}</article>;
        })}{!appointments.length && <p className="subtle-empty">Requests and confirmations will appear here.</p>}</div>
        <p className="chart-footnote">You can message the psychologist from Messages. A Google Meet link appears here if the psychologist adds one.</p>
      </section>
    </div>
    <div className="support-reminder"><Heart size={15} /> A session request is not an emergency service. If you feel unsafe or need urgent help, contact a trusted adult or local emergency services.</div>
  </section>;
}

function HomeDashboard({ profile, professionals, onlineIds, onNavigate, onOpenProfessional }: {
  profile: Profile;
  professionals: Profile[];
  onlineIds: Set<string>;
  onNavigate: (view: View) => void;
  onOpenProfessional: (person: Profile) => void;
}) {
  const [checkins, setCheckins] = useState<DashboardCheckin[]>([]);
  const [journalCount, setJournalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    let refreshTimeout = 0;
    const refresh = async () => {
      try {
        const [checkinResult, journalResult] = await Promise.all([
          client.from("mood_checkins").select("score,created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(120),
          client.from("diary_entries").select("id", { count: "exact", head: true }).eq("user_id", profile.id),
        ]);
        if (checkinResult.error) throw checkinResult.error;
        if (journalResult.error) throw journalResult.error;
        if (!active) return;
        setCheckins((checkinResult.data ?? []) as DashboardCheckin[]);
        setJournalCount(journalResult.count ?? 0);
        setError("");
      } catch (reason) {
        if (active) setError(`Your overview couldn't be refreshed: ${getErrorMessage(reason)}`);
      } finally {
        if (active) setLoading(false);
      }
    };
    const scheduleRefresh = () => {
      window.clearTimeout(refreshTimeout);
      refreshTimeout = window.setTimeout(() => { if (active) void refresh(); }, 180);
    };
    void refresh();
    const channel = client.channel(`home-overview-${profile.id}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "mood_checkins", filter: `user_id=eq.${profile.id}`,
      }, scheduleRefresh)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "diary_entries", filter: `user_id=eq.${profile.id}`,
      }, scheduleRefresh)
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setError("Live overview updates are temporarily unavailable; this view will keep checking.");
        }
      });
    const fallbackTimer = window.setInterval(() => { if (active) void refresh(); }, 45000);
    return () => {
      active = false;
      window.clearTimeout(refreshTimeout);
      window.clearInterval(fallbackTimer);
      void client.removeChannel(channel);
    };
  }, [profile.id]);

  const today = new Date();
  const todayKey = dateKey(today);
  const series = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);
    const byDay = new Map<string, number>();
    for (const entry of checkins) {
      const key = dateKey(new Date(entry.created_at));
      if (!byDay.has(key)) byDay.set(key, entry.score);
    }
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return {
        key: dateKey(date),
        label: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date),
        score: byDay.get(dateKey(date)) ?? null,
      };
    });
  }, [checkins]);
  const recentStart = new Date();
  recentStart.setHours(0, 0, 0, 0);
  recentStart.setDate(recentStart.getDate() - 6);
  const checkinsThisWeek = checkins.filter((entry) => new Date(entry.created_at) >= recentStart).length;
  const todayCheckin = checkins.find((entry) => dateKey(new Date(entry.created_at)) === todayKey);
  const todayMood = todayCheckin ? moodOptions.find((mood) => mood.score === todayCheckin.score) : null;
  const streak = calculateCheckinStreak(checkins);
  const points = series.flatMap((day, index) => day.score === null ? [] : [{
    x: 48 + index * (544 / 6),
    y: 24 + (5 - day.score) * 34,
    ...day,
  }]);
  const linePath = points.map((point, index) => `${index ? "L" : "M"} ${point.x} ${point.y}`).join(" ");
  const areaPath = points.length > 1
    ? `${linePath} L ${points[points.length - 1].x} 160 L ${points[0].x} 160 Z`
    : "";
  const firstName = profile.display_name.trim().split(/\s+/)[0] || "there";
  const hour = today.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <section className="content-page home-page">
      <header className="home-heading">
        <div>
          <span className="eyebrow"><Sparkles size={12} /> YOUR SPACE, AT YOUR PACE</span>
          <h1>{greeting}, {firstName}<span className="heading-period">.</span></h1>
          <p>Your week, at a glance.</p>
        </div>
        <div className="home-date"><CalendarDays size={15} />{new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" }).format(today)}</div>
      </header>

      <section className="home-hero">
        <div className="home-hero-copy">
          <span className="home-hero-kicker"><span /> A LITTLE CARE, EVERY DAY</span>
          <h2>{todayMood ? `Today: ${todayMood.label.toLowerCase()}.` : "A moment for how today feels."}</h2>
          <p>{todayMood ? "Your private check-in is saved." : "One private check-in. No pressure."}</p>
          <button className="home-hero-button" onClick={() => onNavigate("checkin")}>
            {todayMood ? "Open check-in" : "Check in"} <ArrowRight size={15} />
          </button>
        </div>
        <div className="home-hero-art" aria-hidden="true">
          <span className="home-orbit home-orbit-one" />
          <span className="home-orbit home-orbit-two" />
          <div className="home-heart-mark"><Heart size={30} /></div>
          <span className="home-art-dot home-art-dot-one" />
          <span className="home-art-dot home-art-dot-two" />
        </div>
      </section>

      <div className="home-stats">
        <article className="home-stat-card">
          <span className="home-stat-icon"><CalendarDays size={16} /></span>
          <div><small>CHECK-INS · LAST 7 DAYS</small><strong>{loading ? "—" : `${checkinsThisWeek} / 7`}</strong><span>little moments for you</span></div>
        </article>
        <article className="home-stat-card">
          <span className="home-stat-icon home-stat-icon-journal"><BookHeart size={16} /></span>
          <div><small>PRIVATE JOURNAL</small><strong>{loading ? "—" : journalCount}</strong><span>{journalCount === 1 ? "reflection saved" : "reflections saved"}</span></div>
        </article>
        <article className="home-stat-card">
          <span className="home-stat-icon home-stat-icon-streak"><Flame size={16} /></span>
          <div><small>CHECK-IN STREAK</small><strong>{loading ? "—" : streak}</strong><span>{streak === 1 ? "day in a row" : "days in a row"}</span></div>
        </article>
      </div>

      <section className="home-professionals">
        <div className="home-professionals-heading">
          <div><span className="eyebrow">VERIFIED PROFESSIONAL SUPPORT</span><h2>Psychologists</h2><p>Connect privately with a verified GWIZA psychologist.</p></div>
          <button className="home-text-action" onClick={() => onNavigate("people")}>View community <ArrowRight size={13} /></button>
        </div>
        {professionals.length ? (
          <div className="home-professional-list">
            {professionals.slice(0, 6).map((person) => {
              const online = onlineIds.has(person.id);
              return <button className="home-professional-card" key={person.id} onClick={() => onOpenProfessional(person)} aria-label={`Start a chat with verified psychologist ${person.display_name}`}>
                <span className="home-professional-avatar">{person.avatar_url ? <img src={person.avatar_url} alt="" /> : initials(person.display_name)}<i className={online ? "is-online" : ""} /></span>
                <b data-no-translate>{person.display_name}</b>
                <small>{person.school || "Verified psychologist"}</small>
                <span className={`home-professional-status ${online ? "is-online" : ""}`}>{online ? "Online now" : "Verified psychologist"}</span>
              </button>;
            })}
          </div>
        ) : <div className="home-professionals-empty">Verified psychologists will appear here when they join GWIZA.</div>}
      </section>

      <div className="home-overview-grid">
        <section className="home-trend-card">
          <div className="home-card-heading">
            <div><span className="eyebrow">YOUR LAST 7 DAYS</span><h2><Activity size={17} /> Your check-in rhythm</h2></div>
            <button className="home-text-action" onClick={() => onNavigate("checkin")}>Check in <ArrowRight size={13} /></button>
          </div>
          {loading ? <div className="home-chart-empty">Loading your private check-ins…</div> : points.length ? (
            <svg className="home-chart" viewBox="0 0 640 210" role="img" aria-label="Your self-reported mood check-ins over the last seven days, on a scale from one to five">
              <defs><linearGradient id="home-chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--blue)" stopOpacity=".2" /><stop offset="100%" stopColor="var(--blue)" stopOpacity="0" /></linearGradient></defs>
              {[1, 2, 3, 4, 5].map((score) => {
                const y = 24 + (5 - score) * 34;
                return <g key={score}><line x1="48" x2="592" y1={y} y2={y} stroke="var(--line)" strokeDasharray={score === 3 ? undefined : "3 5"} /><text x="20" y={y + 3} fill="var(--muted-2)" fontSize="9">{score}</text></g>;
              })}
              {areaPath && <path d={areaPath} fill="url(#home-chart-fill)" />}
              {linePath && <path d={linePath} fill="none" stroke="var(--blue)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
              {points.map((point) => <circle key={point.key} cx={point.x} cy={point.y} r="5" fill="var(--surface)" stroke="var(--blue)" strokeWidth="3"><title>{`${point.label}: ${point.score} of 5`}</title></circle>)}
              {series.map((day, index) => <text key={day.key} x={48 + index * (544 / 6)} y="194" textAnchor="middle" fill="var(--muted)" fontSize="9">{day.label}</text>)}
            </svg>
          ) : (
            <div className="home-chart-empty">
              <span className="home-empty-mark"><Activity size={18} /></span>
              <b>{checkins.length ? "No check-ins in the last seven days." : "Your rhythm starts with one check-in."}</b>
              <span>{checkins.length ? "Your earlier check-ins remain in your personal history." : "Your own check-ins will appear here. Nothing is filled in for you."}</span>
              <button className="soft-button" onClick={() => onNavigate("checkin")}>Start a check-in <ArrowRight size={13} /></button>
            </div>
          )}
          <div className="home-chart-foot"><span>1 = heavy</span><span>5 = good</span><span>Only your check-ins are shown · not a diagnosis</span></div>
        </section>
        <aside className="home-prompt-card">
          <span className="home-prompt-icon"><Sparkles size={17} /></span>
          <span className="eyebrow">A GENTLE REMINDER</span>
          <h3>Small steps still count.</h3>
          <p>You don't have to solve everything today. Write a thought, send a hello, or simply take a breath.</p>
          <div className="home-prompt-rule" />
          <button className="home-text-action" onClick={() => onNavigate("journal")}>Write a private reflection <ArrowRight size={13} /></button>
        </aside>
      </div>

      <section className="home-actions-section">
        <div className="home-section-title"><div><span className="eyebrow">WHEN YOU'RE READY</span><h2>Choose your next step</h2></div></div>
        <div className="home-actions">
          <button className="home-action-card" onClick={() => onNavigate("journal")}><span className="home-action-icon"><BookHeart size={17} /></span><span><b>Write it out</b><small>Your journal is private to you.</small></span><ArrowRight size={14} /></button>
          <button className="home-action-card" onClick={() => onNavigate("chats")}><span className="home-action-icon home-action-chat"><MessageCircle size={17} /></span><span><b>Find a listening ear</b><small>Connect with your community.</small></span><ArrowRight size={14} /></button>
          <button className="home-action-card" onClick={() => onNavigate("people")}><span className="home-action-icon home-action-people"><Users size={17} /></span><span><b>Meet the community</b><small>Say hello at your own pace.</small></span><ArrowRight size={14} /></button>
        </div>
      </section>
      {error && <p className="home-data-error" role="status">{error}</p>}
      <p className="home-privacy"><ShieldCheck size={13} /> Your journal and check-ins are private to you. GWIZA offers peer support, not diagnosis or emergency care.</p>
    </section>
  );
}

function Messages({
  profile, conversations, people, loading, active, setActive, refresh, onNotice,
  onlineIds, onOpenPerson,
}: {
  profile: Profile;
  conversations: Conversation[];
  people: Profile[];
  onlineIds: Set<string>;
  loading: boolean;
  active: Conversation | null;
  setActive: (conversation: Conversation | null) => void;
  refresh: (showLoading?: boolean) => Promise<void>;
  onNotice: (message: string) => void;
  onOpenPerson: (person: Profile) => void;
}) {
  const [search, setSearch] = useState("");
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [actionConversationId, setActionConversationId] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const [deletingConversationId, setDeletingConversationId] = useState("");
  const [conversationListWidth, setConversationListWidth] = useState(250);
  const [isResizingList, setIsResizingList] = useState(false);
  const messagesLayoutRef = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => conversations.filter((item) => (item.title ?? item.kind).toLowerCase().includes(search.toLowerCase())), [conversations, search]);
  const psychologists = people.filter((person) => person.role === "psychologist");
  const communityMembers = people.filter((person) => person.role !== "psychologist");
  function getConversationListWidth(requestedWidth: number) {
    const layout = messagesLayoutRef.current;
    if (!layout) return conversationListWidth;
    const maxWidth = Math.max(180, Math.min(460, layout.clientWidth * 0.48));
    return Math.round(Math.max(180, Math.min(maxWidth, requestedWidth)));
  }
  function applyConversationListWidth(requestedWidth: number, save = false) {
    const width = getConversationListWidth(requestedWidth);
    messagesLayoutRef.current?.style.setProperty("--conversation-list-width", `${width}px`);
    if (save) setConversationListWidth(width);
    return width;
  }
  useEffect(() => {
    if (!actionConversationId) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(".conversation-actions-menu, .conversation-more")) {
        setActionConversationId("");
      }
    };
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [actionConversationId]);
  async function deleteConversation(conversation: Conversation) {
    setDeletingConversationId(conversation.id);
    try {
      const { error } = await supabase!.from("conversations").delete().eq("id", conversation.id);
      if (error) onNotice(error.message);
      else {
        if (active?.id === conversation.id) setActive(null);
        await refresh();
      }
    } catch (error) {
      onNotice(`This conversation could not be deleted: ${getErrorMessage(error)}`);
    } finally {
      setDeletingConversationId("");
      setActionConversationId("");
    }
  }
  return (
    <div ref={messagesLayoutRef} className={`messages-layout ${active ? "conversation-open" : ""} ${isResizingList ? "is-resizing-list" : ""}`}>
      <section className="conversation-list">
        <div className="page-heading compact-heading"><div><h1>Chats<span className="heading-period">.</span></h1></div><button className="primary-icon-button" onClick={() => setShowNewGroup(true)} title="Create a group"><Plus size={19} /></button></div>
        <div className="list-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search chats" /></div>
        <div className="online-label">CHATS <span className="list-count">{visible.length}</span></div>
        <div className="conversation-scroll">
          {loading && <div className="subtle-empty">Loading your space…</div>}
          {!loading && visible.map((conversation) => {
            const canDelete = conversation.kind === "group"
              ? conversation.created_by === profile.id || profile.role === "admin"
              : conversation.kind === "direct" && conversation.created_by === profile.id;
            return (
              <div className="conversation-row-wrap" key={conversation.id}>
                <button
                  className={`conversation-row ${active?.id === conversation.id ? "selected" : ""}`}
                  onClick={() => setActive(conversation)}
                  onContextMenu={(event) => {
                    if (!canDelete) return;
                    event.preventDefault();
                    setActionConversationId(conversation.id);
                  }}
                  aria-label={`Open ${conversation.title ?? (conversation.kind === "anonymous" ? "anonymous circle" : "conversation")}`}
                >
                  <div className={`conversation-avatar ${conversation.kind === "anonymous" ? "anon-avatar" : ""}`}>{conversation.kind === "anonymous" ? <ShieldCheck size={19} /> : initials(conversation.title ?? "Group")}</div>
                  <div className="conversation-details"><b>{conversation.title ?? (conversation.kind === "anonymous" ? "The anonymous circle" : "Support group")}</b><small>{conversation.kind === "anonymous" ? "Anonymous group" : conversation.kind === "group" ? "Group chat" : "Private chat"}</small></div>
                  <span className="conversation-time">{conversation.kind === "anonymous" ? "SAFE" : ""}</span>
                </button>
                {canDelete && <button className="conversation-more" onClick={() => setActionConversationId(actionConversationId === conversation.id ? "" : conversation.id)} aria-label="Conversation actions" title="Conversation actions"><MoreHorizontal size={17} /></button>}
                {actionConversationId === conversation.id && canDelete && (
                  <div className="conversation-actions-menu">
                    <button className="delete-action" disabled={deletingConversationId === conversation.id} onClick={() => {
                      setActionConversationId("");
                      setConfirmation({
                        title: "Delete this chat?",
                        message: "This permanently deletes the conversation and its messages for everyone. This cannot be undone.",
                        confirmLabel: "Delete chat",
                        onConfirm: () => void deleteConversation(conversation),
                      });
                    }}><Trash2 size={13} /> Delete chat</button>
                  </div>
                )}
              </div>
            );
          })}
          {!loading && !visible.length && <div className="subtle-empty">{conversations.length ? "No chats match." : "No chats yet."}</div>}
        </div>
        <div className="list-divider" />
        <div className="online-label">VERIFIED PSYCHOLOGISTS</div>
        <div className="people-mini-list">
          {psychologists.slice(0, 4).map((person) => (
            <button className="person-row" key={person.id} onClick={() => onOpenPerson(person)}>
              <span className="avatar-status-wrap"><span className="avatar avatar-mini">{person.avatar_url ? <img src={person.avatar_url} alt="" /> : initials(person.display_name)}</span>{onlineIds.has(person.id) && <i className="status-dot" aria-label="Online" />}</span>
              <span className="person-name">{person.display_name}</span>
              <span className="person-role">{onlineIds.has(person.id) ? "Online now" : "Verified psychologist"}</span>
            </button>
          ))}
          {!psychologists.length && <div className="subtle-empty">No verified psychologists are listed yet.</div>}
        </div>
        <div className="online-label">COMMUNITY MEMBERS</div>
        <div className="people-mini-list">
          {communityMembers.slice(0, 4).map((person) => (
            <button className="person-row" key={person.id} onClick={() => onOpenPerson(person)}>
              <span className="avatar-status-wrap"><span className="avatar avatar-mini">{person.avatar_url ? <img src={person.avatar_url} alt="" /> : initials(person.display_name)}</span>{onlineIds.has(person.id) && <i className="status-dot" aria-label="Online" />}</span>
              <span className="person-name">{person.display_name}</span>
              <span className="person-role">{onlineIds.has(person.id) ? "Online now" : "Community member"}</span>
            </button>
          ))}
          {!communityMembers.length && <div className="subtle-empty">No community members are listed yet.</div>}
        </div>
      </section>
      <div
        className="conversation-resizer"
        role="separator"
        aria-label="Resize chat list"
        title="Drag to resize"
        aria-orientation="vertical"
        aria-valuemin={180}
        aria-valuemax={460}
        aria-valuenow={conversationListWidth}
        aria-valuetext={`${conversationListWidth} pixels`}
        tabIndex={0}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          applyConversationListWidth(event.clientX - (messagesLayoutRef.current?.getBoundingClientRect().left ?? 0));
          setIsResizingList(true);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            applyConversationListWidth(event.clientX - (messagesLayoutRef.current?.getBoundingClientRect().left ?? 0));
          }
        }}
        onPointerUp={(event) => {
          applyConversationListWidth(event.clientX - (messagesLayoutRef.current?.getBoundingClientRect().left ?? 0), true);
          setIsResizingList(false);
        }}
        onPointerCancel={() => setIsResizingList(false)}
        onLostPointerCapture={() => setIsResizingList(false)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          applyConversationListWidth(conversationListWidth + (event.key === "ArrowRight" ? 16 : -16), true);
        }}
      />
      {active ? <ChatWindow key={active.id} profile={profile} conversation={active} conversations={conversations} onlineIds={onlineIds} onBack={() => setActive(null)} /> : (
        <section className="chat-placeholder"><div className="placeholder-art"><div className="placeholder-orbit orbit-one" /><div className="placeholder-orbit orbit-two" /><div className="placeholder-center"><MessageCircle size={27} /></div><span className="float-dot dot-one" /><span className="float-dot dot-two" /></div><h2>Select a chat</h2><button className="soft-button" onClick={() => void refresh(true)}><Compass size={15} /> Refresh</button></section>
      )}
      {showNewGroup && <NewGroup people={people} profile={profile} onClose={() => setShowNewGroup(false)} onCreated={(conversation) => { setShowNewGroup(false); setActive(conversation); void refresh(); }} onNotice={onNotice} />}
      <ConfirmationDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </div>
  );
}

function ChatWindow({
  profile, conversation, conversations, onlineIds, onBack,
}: {
  profile: Profile;
  conversation: Conversation;
  conversations: Conversation[];
  onlineIds: Set<string>;
  onBack: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<Record<string, string>>({});
  const [myMessageIds, setMyMessageIds] = useState<Set<string>>(() => new Set());
  const [reactions, setReactions] = useState<Record<string, MessageReaction[]>>({});
  const [delivery, setDelivery] = useState<Record<string, MessageDelivery>>({});
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingId, setEditingId] = useState("");
  const [editDraft, setEditDraft] = useState("");
  const [menuMessageId, setMenuMessageId] = useState("");
  const [emojiPickerId, setEmojiPickerId] = useState("");
  const [forwardId, setForwardId] = useState("");
  const [busyMessageId, setBusyMessageId] = useState("");
  const [errorText, setErrorText] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const messageEmojis = ["👍", "❤️", "😂", "😮", "😢", "🙏", "✨", "🎉", "💚", "🤗", "😔", "👏"];
  const draftKey = `gwiza:chat-draft:${profile.id}:${conversation.id}`;
  const [draftReadyKey, setDraftReadyKey] = useState("");

  useEffect(() => {
    setDraftReadyKey("");
    try {
      setDraft(sessionStorage.getItem(draftKey) ?? "");
    } catch (error) {
      setDraft("");
      setErrorText(`This tab couldn't restore your message draft: ${getErrorMessage(error)}`);
    }
    setDraftReadyKey(draftKey);
  }, [draftKey]);

  useEffect(() => {
    if (draftReadyKey !== draftKey) return;
    try {
      if (draft) sessionStorage.setItem(draftKey, draft);
      else sessionStorage.removeItem(draftKey);
    } catch (error) {
      setErrorText(`This tab couldn't save your message draft: ${getErrorMessage(error)}`);
    }
  }, [draft, draftKey, draftReadyKey]);

  useEffect(() => {
    if (!emojiPickerId && !menuMessageId && !forwardId) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest(".message-action-panel, .message-emoji-picker, .message-forward-picker, .composer-emoji-picker, .message-more, .composer-emoji")) return;
      setEmojiPickerId("");
      setMenuMessageId("");
      setForwardId("");
    };
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [emojiPickerId, forwardId, menuMessageId]);

  useEffect(() => {
    let active = true;
    const messageFields = conversation.kind === "anonymous"
      ? "id,conversation_id,sender_id,sender_alias,body,created_at,edited_at,is_forwarded,reply_to_id"
      : "id,conversation_id,sender_id,sender_alias,body,created_at,edited_at,is_forwarded,reply_to_id,profiles(display_name,avatar_url)";

    const refreshFeatures = async () => {
      try {
        const [reactionResult, deliveryResult, ownedResult] = await Promise.all([
          supabase!.rpc("get_gwiza_reaction_summary", { target_conversation_id: conversation.id }),
          supabase!.rpc("get_gwiza_delivery_summary", { target_conversation_id: conversation.id }),
          supabase!.rpc("get_gwiza_my_message_ids", { target_conversation_id: conversation.id }),
        ]);
        if (!active) return;
        if (reactionResult.error) setErrorText(reactionResult.error.message);
        else {
          const byMessage: Record<string, MessageReaction[]> = {};
          for (const reaction of (reactionResult.data ?? []) as MessageReaction[]) {
            (byMessage[reaction.message_id] ??= []).push(reaction);
          }
          setReactions(byMessage);
        }
        if (deliveryResult.error) setErrorText(deliveryResult.error.message);
        else {
          const byMessage = Object.fromEntries(
            ((deliveryResult.data ?? []) as MessageDelivery[]).map((status) => [status.message_id, status]),
          );
          setDelivery(byMessage);
        }
        if (ownedResult.error) setErrorText(ownedResult.error.message);
        else setMyMessageIds(new Set(((ownedResult.data ?? []) as { message_id: string }[]).map((item) => item.message_id)));
      } catch (error) {
        if (active) setErrorText(`Message status could not be refreshed: ${getErrorMessage(error)}`);
      }
    };

    const markRead = async () => {
      try {
        const { error } = await supabase!.rpc("mark_gwiza_conversation_read", { target_conversation_id: conversation.id });
        if (!active) return;
        if (error) setErrorText(error.message);
        else await refreshFeatures();
      } catch (error) {
        if (active) setErrorText(`Read status could not be updated: ${getErrorMessage(error)}`);
      }
    };

    const load = async () => {
      const { data, error } = await supabase!.from("messages").select(messageFields).eq("conversation_id", conversation.id).order("created_at", { ascending: true }).limit(200);
      if (!active) return;
      if (error) { setErrorText(error.message); }
      else setMessages((data ?? []) as unknown as ChatMessage[]);
      const { data: memberData, error: memberError } = await supabase!.from("conversation_members").select("user_id,display_name").eq("conversation_id", conversation.id);
      if (!active) return;
      if (memberError) setErrorText(memberError.message);
      else {
        setMembers(Object.fromEntries((memberData ?? []).map((member) => [member.user_id, member.display_name || "A community member"])));
      }
      setLoading(false);
      if (!error) await markRead();
    };
    const refreshMessages = async () => {
      const { data, error } = await supabase!.from("messages").select(messageFields).eq("conversation_id", conversation.id).order("created_at", { ascending: true }).limit(200);
      if (!active) return;
      if (error) setErrorText(`Messages could not be refreshed: ${error.message}`);
      else setMessages((data ?? []) as unknown as ChatMessage[]);
    };
    void load();
    let realtimeUnavailable = false;
    const channel = supabase!.channel(`chat-${conversation.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conversation.id}` }, (payload) => {
        const nextMessage = payload.new as ChatMessage;
        setMessages((current) => current.some((message) => message.id === nextMessage.id) ? current : [...current, nextMessage]);
        void markRead();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${conversation.id}` }, (payload) => {
        const updated = payload.new as ChatMessage;
        setMessages((current) => current.map((message) => message.id === updated.id ? { ...message, body: updated.body, edited_at: updated.edited_at } : message));
      })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "messages", filter: `conversation_id=eq.${conversation.id}` }, (payload) => {
        const removedId = (payload.old as { id?: string }).id;
        if (removedId) setMessages((current) => current.filter((message) => message.id !== removedId));
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") realtimeUnavailable = false;
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          realtimeUnavailable = true;
          if (active) setErrorText("Live chat updates are reconnecting; messages will refresh periodically.");
        }
      });
    const refreshTimer = window.setInterval(() => {
      void refreshFeatures();
      if (realtimeUnavailable) void refreshMessages();
    }, 8000);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
      void supabase!.removeChannel(channel);
    };
  }, [conversation.id, conversation.kind, profile.id]);

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || busy) return;
    if (body.length > 4000) { setErrorText("Messages can be up to 4,000 characters."); return; }
    setBusy(true);
    setErrorText("");
    try {
      const { data, error } = await supabase!.from("messages").insert({
        conversation_id: conversation.id,
        sender_id: profile.id,
        body,
        reply_to_id: replyTo?.id ?? null,
      }).select("id,conversation_id,sender_id,sender_alias,body,created_at,edited_at,is_forwarded,reply_to_id").single();
      if (error) throw error;
      setDraft("");
      setReplyTo(null);
      setMessages((current) => current.some((message) => message.id === data.id) ? current : [...current, data as ChatMessage]);
    } catch (error) {
      setErrorText(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function reactTo(messageId: string, emoji: string) {
    setBusyMessageId(messageId);
    setErrorText("");
    try {
      const { error } = await supabase!.rpc("toggle_gwiza_message_reaction", { target_message_id: messageId, selected_emoji: emoji });
      if (error) setErrorText(error.message);
      else {
        const { data, error: loadError } = await supabase!.rpc("get_gwiza_reaction_summary", { target_conversation_id: conversation.id });
        if (loadError) setErrorText(loadError.message);
        else {
          const byMessage: Record<string, MessageReaction[]> = {};
          for (const reaction of (data ?? []) as MessageReaction[]) (byMessage[reaction.message_id] ??= []).push(reaction);
          setReactions(byMessage);
        }
      }
    } catch (error) {
      setErrorText(getErrorMessage(error));
    } finally {
      setEmojiPickerId("");
      setBusyMessageId("");
    }
  }

  async function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = editDraft.trim();
    if (!body || !editingId) return;
    setBusyMessageId(editingId);
    try {
      const { data, error } = await supabase!.rpc("edit_gwiza_message", { target_message_id: editingId, replacement_body: body });
      if (error) setErrorText(error.message);
      else {
        const editedAt = data as string;
        setMessages((current) => current.map((message) => message.id === editingId ? { ...message, body, edited_at: editedAt } : message));
        setEditingId("");
        setEditDraft("");
        setMenuMessageId("");
      }
    } catch (error) {
      setErrorText(getErrorMessage(error));
    } finally {
      setBusyMessageId("");
    }
  }

  async function deleteMessage(messageId: string) {
    setBusyMessageId(messageId);
    try {
      const { error } = await supabase!.rpc("delete_gwiza_message", { target_message_id: messageId });
      if (error) setErrorText(error.message);
      else setMessages((current) => current.filter((message) => message.id !== messageId));
    } catch (error) {
      setErrorText(getErrorMessage(error));
    } finally {
      setBusyMessageId("");
      setMenuMessageId("");
    }
  }

  async function forwardMessage(messageId: string, destinationId: string) {
    if (!destinationId) return;
    setBusyMessageId(messageId);
    try {
      const { error } = await supabase!.rpc("forward_gwiza_message", {
        source_message_id: messageId,
        destination_conversation_id: destinationId,
      });
      if (error) setErrorText(error.message);
      else setForwardId("");
    } catch (error) {
      setErrorText(getErrorMessage(error));
    } finally {
      setBusyMessageId("");
      setMenuMessageId("");
    }
  }

  const title = conversation.kind === "anonymous" ? "The anonymous circle" : conversation.title || "Support conversation";
  const peerOnline = conversation.kind === "direct" && Object.keys(members).some((memberId) => memberId !== profile.id && onlineIds.has(memberId));
  const destinations = conversations.filter((item) => item.id !== conversation.id);
  const addEmoji = (emoji: string) => {
    setDraft((current) => `${current}${emoji}`);
    setEmojiPickerId("");
  };
  return (
    <section className="chat-window">
      <header className="chat-header">
        <button className="icon-button chat-back" onClick={onBack} aria-label="Back to conversations"><ArrowLeft size={18} /></button>
        <div className={`conversation-avatar chat-header-avatar ${conversation.kind === "anonymous" ? "anon-avatar" : ""}`}>{conversation.kind === "anonymous" ? <ShieldCheck size={17} /> : initials(title)}</div>
        <div className="chat-title"><b>{title}</b><small>{peerOnline && <span className="online-dot" />} {conversation.kind === "anonymous" ? "Anonymous" : conversation.kind === "group" ? "Group chat" : peerOnline ? "Online" : "Private chat"}</small></div>
      </header>
      {conversation.kind === "anonymous" && <div className="anonymous-banner"><ShieldCheck size={14} /> Anonymous chat · keep this space private.</div>}
      <div className="chat-messages">
        {loading && <div className="subtle-empty">Loading messages…</div>}
        {!loading && messages.length === 0 && <div className="chat-empty-state">No messages yet</div>}
        {messages.map((message, index) => {
          const mine = myMessageIds.has(message.id);
          const previous = messages[index - 1];
          const alias = conversation.kind === "anonymous"
            ? message.sender_alias ?? "A quiet friend"
            : members[message.sender_id ?? ""] ?? message.profiles?.display_name ?? "Community member";
          const status = delivery[message.id];
          const quotedMessage = message.reply_to_id ? messages.find((item) => item.id === message.reply_to_id) : null;
          const canEdit = mine && Date.now() - new Date(message.created_at).getTime() <= 15 * 60 * 1000;
          return (
            <div key={message.id} className={`message-line ${mine ? "mine" : ""}`} onContextMenu={(event) => {
              event.preventDefault();
              setMenuMessageId(message.id);
              setEmojiPickerId("");
              setForwardId("");
            }}>
              {!mine && <div className="message-avatar">{initials(alias)}</div>}
              <div className="message-body-wrap">
                {!mine && <span className="message-sender">{conversation.kind === "anonymous" ? alias : alias}</span>}
                {menuMessageId === message.id && (
                  <div className="message-action-panel">
                    <button onClick={() => setEmojiPickerId(emojiPickerId === message.id ? "" : message.id)}><Smile size={13} /> React</button>
                    <button onClick={() => { setReplyTo(message); setMenuMessageId(""); }}><CornerUpLeft size={13} /> Reply</button>
                    <button onClick={() => { setForwardId(forwardId === message.id ? "" : message.id); setMenuMessageId(""); }}><Forward size={13} /> Forward</button>
                    {canEdit && <button onClick={() => { setEditingId(message.id); setEditDraft(message.body); setMenuMessageId(""); }}><Pencil size={13} /> Edit</button>}
                    {mine && <button className="delete-action" onClick={() => {
                      setMenuMessageId("");
                      setConfirmation({
                        title: "Delete this message?",
                        message: "This removes the message for everyone in this conversation. This cannot be undone.",
                        confirmLabel: "Delete message",
                        onConfirm: () => void deleteMessage(message.id),
                      });
                    }} disabled={busyMessageId === message.id}><Trash2 size={13} /> Delete</button>}
                  </div>
                )}
                {emojiPickerId === message.id && (
                  <div className="message-emoji-picker" aria-label="Choose a reaction">
                    {messageEmojis.map((emoji) => <button key={emoji} onClick={() => void reactTo(message.id, emoji)} disabled={busyMessageId === message.id} aria-label={`React with ${emoji}`}>{emoji}</button>)}
                  </div>
                )}
                {forwardId === message.id && (
                  <div className="message-forward-picker">
                    <select aria-label="Choose where to forward this message" defaultValue="" onChange={(event) => void forwardMessage(message.id, event.target.value)}>
                      <option value="" disabled>Choose a conversation…</option>
                      {destinations.map((destination) => <option key={destination.id} value={destination.id}>{destination.title || (destination.kind === "anonymous" ? "The anonymous circle" : "Support group")}</option>)}
                    </select>
                    <button onClick={() => setForwardId("")}>Cancel</button>
                  </div>
                )}
                {editingId === message.id ? (
                  <form className="message-edit-form" onSubmit={(event) => void saveEdit(event)}>
                    <textarea aria-label="Edit message" value={editDraft} onChange={(event) => setEditDraft(event.target.value)} maxLength={4000} autoFocus />
                    <div><button type="button" onClick={() => setEditingId("")}>Cancel</button><button type="submit" disabled={!editDraft.trim() || busyMessageId === message.id}>Save edit</button></div>
                  </form>
                ) : (
                  <>
                    {message.is_forwarded && <span className="forwarded-label"><Forward size={11} /> Forwarded</span>}
                    {quotedMessage && <div className="message-reply-preview"><CornerUpLeft size={11} /><span>{quotedMessage.body}</span></div>}
                    <div className={`message-bubble ${mine ? "mine-bubble" : ""}`}>{message.body}</div>
                    {message.edited_at && <span className="edited-label">Edited</span>}
                  </>
                )}
                {(reactions[message.id]?.length ?? 0) > 0 && <div className="message-reactions">{reactions[message.id]?.map((reaction) => <button key={reaction.emoji} className={reaction.reacted_by_me ? "my-reaction" : ""} onClick={() => void reactTo(message.id, reaction.emoji)} title={`${reaction.reaction_count} reaction${reaction.reaction_count === 1 ? "" : "s"}`}>{reaction.emoji}<span>{reaction.reaction_count}</span></button>)}</div>}
                <div className="message-meta">
                  {(!previous || new Date(message.created_at).getTime() - new Date(previous.created_at).getTime() > 90000) && <span className="message-time">{formatTime(message.created_at)}</span>}
                  {message.edited_at && <span className="edited-meta">edited</span>}
                  {mine && <span className={`message-ticks ${status && status.recipient_count > 0 && status.read_count >= status.recipient_count ? "read-ticks" : ""}`} title={status?.recipient_count ? `${status.read_count} of ${status.recipient_count} recipients read` : "Sent"}><CheckCheck size={13} /></span>}
                  <button className="message-more" onClick={() => setMenuMessageId(menuMessageId === message.id ? "" : message.id)} aria-label="Message actions" title="Message actions"><MoreHorizontal size={15} /></button>
                </div>
              </div>
            </div>
          );
        })}
        {errorText && <p className="inline-error" role="alert">{errorText}</p>}
      </div>
      {replyTo && <div className="replying-to"><CornerUpLeft size={14} /><span><b>Replying to {myMessageIds.has(replyTo.id) ? "your message" : "a message"}</b><small>{replyTo.body}</small></span><button className="icon-button" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><X size={15} /></button></div>}
      <form className="message-composer" onSubmit={(event) => void send(event)}>
        <button type="button" className={`composer-emoji ${emojiPickerId === "composer" ? "selected" : ""}`} onClick={() => setEmojiPickerId(emojiPickerId === "composer" ? "" : "composer")} aria-label="Choose an emoji"><Smile size={19} /></button>
        <input aria-label="Write a message" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Message" maxLength={4000} />
        <button className="send-button" type="submit" disabled={!draft.trim() || busy} aria-label="Send message"><Send size={17} /></button>
      </form>
      {emojiPickerId === "composer" && <div className="composer-emoji-picker" aria-label="Choose an emoji">{messageEmojis.map((emoji) => <button key={emoji} onClick={() => addEmoji(emoji)} aria-label={`Insert ${emoji}`}>{emoji}</button>)}</div>}
      <ConfirmationDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </section>
  );
}

function NewGroup({ people, profile, onClose, onCreated, onNotice }: { people: Profile[]; profile: Profile; onClose: () => void; onCreated: (conversation: Conversation) => void; onNotice: (message: string) => void }) {
  const [title, setTitle] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const createLock = useRef(false);
  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createLock.current) return;
    createLock.current = true;
    setBusy(true);
    try {
      const { data, error } = await supabase!.rpc("create_gwiza_group", {
        group_title: title.trim(),
        invited_user_ids: selected,
      });
      if (error) { onNotice(error.message); return; }
      onCreated({
        id: data as string,
        title: title.trim(),
        kind: "group",
        created_at: new Date().toISOString(),
        created_by: profile.id,
      });
    } catch (error) {
      onNotice(`The group could not be created: ${getErrorMessage(error)}`);
    } finally {
      createLock.current = false;
      setBusy(false);
    }
  }
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="modal-card" onSubmit={(event) => void create(event)}><div className="modal-heading"><div><span className="eyebrow">MAKE A SPACE TOGETHER</span><h2>Start a group</h2></div><button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button></div><label>Group name<input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="A name that feels welcoming" maxLength={70} required /></label><div className="member-picker"><span className="form-caption">INVITE PEOPLE</span>{people.map((person) => <label className="member-option" key={person.id}><input type="checkbox" checked={selected.includes(person.id)} onChange={(event) => setSelected(event.target.checked ? [...selected, person.id] : selected.filter((id) => id !== person.id))} /><span className="avatar avatar-mini">{initials(person.display_name)}</span><span data-no-translate>{person.display_name}</span></label>)}</div><button className="primary-button" disabled={busy}>{busy ? "Creating…" : "Create group"} <ArrowRight size={16} /></button></form></div>,
    document.body,
  );
}

function Community({ people, onlineIds, onOpen }: { people: Profile[]; onlineIds: Set<string>; onOpen: (person: Profile) => void }) {
  const [query, setQuery] = useState("");
  const filtered = people.filter((person) => `${person.display_name} ${person.role} ${person.school ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const psychologists = filtered.filter((person) => person.role === "psychologist");
  const members = filtered.filter((person) => person.role !== "psychologist");
  const personCard = (person: Profile, professional: boolean) => {
    const online = onlineIds.has(person.id);
    return <article className={`community-card ${professional ? "professional-community-card" : ""}`} key={person.id}>
      <div className="community-card-top">
        <div className="avatar-status-wrap avatar-large-wrap"><div className="avatar avatar-large">{person.avatar_url ? <img src={person.avatar_url} alt="" /> : initials(person.display_name)}</div>{online && <i className="status-dot" aria-label="Online" />}</div>
        <span className="community-card-tag">{professional ? <><ShieldCheck size={12} /> Verified psychologist</> : online ? "Online" : "Community member"}</span>
      </div>
      <h3 data-no-translate>{person.display_name}</h3><span className="person-school" data-no-translate>{person.school || (professional ? "Verified GWIZA professional" : "GWIZA community")}</span>
      <button className="soft-button" onClick={() => onOpen(person)}><MessageCircle size={14} /> {professional ? "Connect privately" : "Say hello"}</button>
    </article>;
  };
  return <section className="content-page">
    <div className="page-heading"><div><span className="eyebrow">A COMMUNITY THAT LISTENS</span><h1>People<span className="heading-period">.</span></h1><p>Connect at your pace. A kind hello can be enough.</p></div><div className="page-heading-art"><Users size={24} /></div></div>
    <div className="list-search community-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search community" /></div>
    <section className="community-directory-section">
      <div className="community-directory-heading"><div><span className="eyebrow">PROFESSIONAL SUPPORT</span><h2>Verified psychologists</h2><p>These professionals are listed separately from peer community members.</p></div><span>{psychologists.length}</span></div>
      <div className="community-grid">{psychologists.map((person) => personCard(person, true))}{!psychologists.length && <div className="subtle-empty">{query ? "No verified psychologist matched that search." : "No verified psychologists are currently listed."}</div>}</div>
    </section>
    <section className="community-directory-section community-peer-section">
      <div className="community-directory-heading"><div><span className="eyebrow">PEER COMMUNITY</span><h2>Community members</h2><p>Connect with students and the trusted professionals supporting your school.</p></div><span>{members.length}</span></div>
      <div className="community-grid">{members.map((person) => personCard(person, false))}{!members.length && <div className="subtle-empty">{query ? "No community members matched that search." : "No community members are listed yet."}</div>}</div>
    </section>
    <div className="wellbeing-callout"><Heart size={16} /><span>Kindness and listening go a long way. You are in charge of what you share.</span></div>
  </section>;
}

const moodOptions = [
  { score: 1, face: "😔", label: "Heavy", hint: "It feels like a lot right now." },
  { score: 2, face: "😕", label: "Low", hint: "Some things are weighing on me." },
  { score: 3, face: "😐", label: "In-between", hint: "A bit mixed, and that's okay." },
  { score: 4, face: "🙂", label: "Pretty good", hint: "There are some bright spots." },
  { score: 5, face: "😊", label: "Good", hint: "I feel grounded today." },
];

function CheckIn({ profile }: { profile: Profile }) {
  const [score, setScore] = useState<number | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{ score: number; created_at: string }[]>([]);
  const [hasMoodToday, setHasMoodToday] = useState(false);
  const [hasReflectionToday, setHasReflectionToday] = useState(false);
  const [loadingToday, setLoadingToday] = useState(true);
  const [streak, setStreak] = useState(0);
  const today = localDateString();
  const draftKey = `gwiza:checkin-draft:${profile.id}:${today}`;
  const [draftReadyKey, setDraftReadyKey] = useState("");
  const doneToday = hasMoodToday && hasReflectionToday;
  const answeredCount = Object.keys(answers).length;
  useEffect(() => {
    let active = true;
    const loadToday = async () => {
      const [historyResult, reflectionResult] = await Promise.all([
        supabase!.from("mood_checkins").select("score,created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(14),
        supabase!.from("daily_reflections").select("answers").eq("student_id", profile.id).eq("reflection_date", today).maybeSingle(),
      ]);
      if (!active) return;
      if (historyResult.error) setMessage(`Your check-in history could not be loaded: ${historyResult.error.message}`);
      if (reflectionResult.error) setMessage(`Today's reflection could not be loaded: ${reflectionResult.error.message}`);
      const entries = (historyResult.data ?? []) as { score: number; created_at: string }[];
      setHistory(entries);
      const todayMood = entries.find((entry) => new Date(entry.created_at).toDateString() === new Date().toDateString());
      setHasMoodToday(Boolean(todayMood));
      if (todayMood) setScore((current) => current ?? todayMood.score);
      setHasReflectionToday(Boolean(reflectionResult.data));
      const savedAnswers = normalizeReflectionAnswers(reflectionResult.data?.answers);
      setAnswers(savedAnswers);
      setHasReflectionToday(Object.keys(savedAnswers).length === reflectionQuestions.length);
      setStreak(calculateCheckinStreak(entries));
      setLoadingToday(false);
    };
    void loadToday();
    const channel = supabase!.channel(`checkins-live-${profile.id}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "mood_checkins", filter: `user_id=eq.${profile.id}`,
      }, () => { void loadToday(); })
      .on("postgres_changes", {
        event: "*", schema: "public", table: "daily_reflections", filter: `student_id=eq.${profile.id}`,
      }, () => { void loadToday(); })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setMessage("Live check-in updates are temporarily unavailable.");
        }
      });
    const fallbackTimer = window.setInterval(() => { if (active) void loadToday(); }, 45000);
    return () => {
      active = false;
      window.clearInterval(fallbackTimer);
      void supabase!.removeChannel(channel);
    };
  }, [profile.id, today]);
  useEffect(() => {
    setDraftReadyKey("");
    try {
      const saved = sessionStorage.getItem(draftKey);
      if (saved) {
        const draft = JSON.parse(saved) as { score?: unknown; tags?: unknown; note?: unknown; answers?: unknown };
        if ((draft.score === null || (typeof draft.score === "number" && moodOptions.some((mood) => mood.score === draft.score)))
          && Array.isArray(draft.tags) && typeof draft.note === "string") {
          setScore(typeof draft.score === "number" ? draft.score : null);
          setTags(draft.tags.filter((tag): tag is string => typeof tag === "string"));
          setNote(draft.note);
          setAnswers(normalizeReflectionAnswers(draft.answers));
        } else {
          setMessage("A saved check-in draft couldn't be restored because its format was invalid.");
        }
      }
    } catch (error) {
      setMessage(`Your check-in draft couldn't be restored: ${getErrorMessage(error)}`);
    }
    setDraftReadyKey(draftKey);
  }, [draftKey]);
  useEffect(() => {
    if (draftReadyKey !== draftKey) return;
    try {
      if (doneToday || (!score && !tags.length && !note && !answeredCount)) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey, JSON.stringify({ score, tags, note, answers }));
    } catch (error) {
      setMessage(`Your check-in draft couldn't be saved: ${getErrorMessage(error)}`);
    }
  }, [answers, answeredCount, doneToday, draftKey, draftReadyKey, note, score, tags]);
  async function saveCheckin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!score) { setMessage("Choose the feeling closest to today. There is no wrong answer."); return; }
    if (Object.keys(answers).length !== reflectionQuestions.length) { setMessage("Choose one response for each of the 10 short prompts."); return; }
    if (!profile.school_id) { setMessage("Your school connection is missing. Please ask your school administrator to check your account."); return; }
    setBusy(true);
    setMessage("");
    let moodWasAlreadySaved = hasMoodToday;
    try {
      if (!hasMoodToday) {
        const { error } = await supabase!.from("mood_checkins").insert({ user_id: profile.id, score, tags, note: note.trim() || null });
        if (error) throw error;
        const nextHistory = [{ score, created_at: new Date().toISOString() }, ...history];
        setHistory(nextHistory);
        setHasMoodToday(true);
        setStreak(calculateCheckinStreak(nextHistory));
        moodWasAlreadySaved = true;
      }
      const { error } = await supabase!.from("daily_reflections").upsert({
        student_id: profile.id,
        school_id: profile.school_id,
        reflection_date: today,
        answers,
      }, { onConflict: "student_id,reflection_date" });
      if (error) throw error;
      setHasReflectionToday(true);
      setMessage("Your daily check-in and reflection are saved privately. Thank you for taking this moment.");
    } catch (error) {
      setMessage(`${moodWasAlreadySaved ? "Your reflection was not saved" : "Your check-in could not be saved"}: ${getErrorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }
  const tagOptions = ["Rest a little", "Talk to someone", "Get outside", "Ask for school help", "Enjoy a small win", "Take things slowly", "Not sure yet"];
  return <section className="content-page checkin-page">
    <div className="page-heading"><div><span className="eyebrow">A SMALL MOMENT FOR YOU</span><h1>How's today?<span className="heading-period">.</span></h1><p>One short daily pause, all in one place. No grades, pressure, or wrong answers.</p></div><div className="page-heading-art mood-art"><Heart size={24} /></div></div>
    <div className="checkin-layout">
      <form className="checkin-card unified-checkin" onSubmit={(event) => void saveCheckin(event)}>
        <div className="checkin-card-heading"><span className="eyebrow">TODAY'S CHECK-IN</span><div className="checkin-badges">{streak > 0 && <span className="streak-pill">✦ {streak} day{streak === 1 ? "" : "s"}</span>}{doneToday && <span className="completed-pill"><Check size={12} /> COMPLETE</span>}</div></div>
        <h2>First, how does today feel?</h2>
        <p>A quick weather report for yourself—your feeling doesn't need to make sense to anyone else.</p>
        <div className="mood-options">{moodOptions.map((mood) => <button key={mood.score} type="button" className={`mood-option ${score === mood.score ? "selected" : ""}`} onClick={() => setScore(mood.score)} aria-pressed={score === mood.score} disabled={doneToday || hasMoodToday || loadingToday}><span>{mood.face}</span><b>{mood.label}</b></button>)}</div>
        {score && <div className="mood-hint">{moodOptions.find((item) => item.score === score)?.hint}</div>}
        <span className="form-caption">WHAT COULD MAKE TODAY A LITTLE KINDER? <span>OPTIONAL</span></span>
        <div className="tag-list">{tagOptions.map((tag) => <button key={tag} type="button" className={`tag-chip ${tags.includes(tag) ? "selected" : ""}`} onClick={() => setTags((current) => current.includes(tag) ? current.filter((value) => value !== tag) : [...current, tag])} disabled={doneToday || hasMoodToday || loadingToday}>{tag}</button>)}</div>
        <label className="note-label">Anything you'd like to remember? <span>Optional · private to you</span><textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="A thought, a small win, or nothing at all." rows={2} maxLength={1000} disabled={doneToday || hasMoodToday || loadingToday} /></label>
        <div className="daily-reflection-heading"><div><span className="eyebrow">A FEW GENTLE PROMPTS</span><h2>Notice how your day has been.</h2><p>Tap one answer per line. This isn't a test, and no score is calculated.</p></div><span className="reflection-progress">{answeredCount} / {reflectionQuestions.length}</span></div>
        <div className="reflection-list unified-reflection-list">
          {reflectionQuestions.map((question, index) => <fieldset className="reflection-question" key={question} disabled={doneToday || loadingToday}>
            <legend><span>{String(index + 1).padStart(2, "0")}</span>{question}</legend>
            <div className="reflection-options">{reflectionOptions.map((option, value) => <label key={option} className={`${answers[String(index)] === value ? "selected" : ""} reflection-tone-${value}`}>
              <input type="radio" name={`reflection-${index}`} checked={answers[String(index)] === value} onChange={() => setAnswers((current) => ({ ...current, [String(index)]: value }))} />
              <span>{option}</span>
            </label>)}</div>
          </fieldset>)}
        </div>
        <div className="reflection-submit"><div><b>Your school: {profile.school || "Ask your school administrator to confirm your school."}</b><small>Your school can see your student account and school-level totals. Your individual mood, answers, notes, and private journal are not shown to school staff; small-group patterns are suppressed.</small></div>
          <button className="primary-button" disabled={busy || loadingToday || doneToday}>{doneToday ? "Today's check-in is complete" : busy ? "Saving…" : hasMoodToday ? "Finish today's reflection" : "Save today's check-in"} <ArrowRight size={15} /></button>
        </div>
        {loadingToday && <p className="inline-feedback" role="status">Loading today's saved check-in…</p>}
        {message && <p className="inline-feedback" role="status">{message}</p>}
        <small className="private-foot"><ShieldCheck size={13} /> This is a private, non-diagnostic reflection—not a clinically validated assessment.</small>
        {!doneToday && <small className="draft-status">{draftReadyKey === draftKey && (score || tags.length || note || answeredCount) ? "Your unfinished answers are saved in this browser tab." : "Your unfinished answers stay in this browser tab."}</small>}
      </form>
      <aside className="checkin-side"><div className="gentle-prompt"><span className="prompt-spark">✳</span><span className="eyebrow">A GENTLE REMINDER</span><h3>Feelings aren't<br />a test to pass.</h3><p>Every feeling is allowed. You can ask someone for support, even when you can't find the right words.</p><div className="prompt-rule" /><span className="prompt-signoff">One small breath at a time.</span></div>
        <div className="recent-checkins"><span className="form-caption">YOUR RECENT CHECK-INS</span>{history.slice(0, 5).map((item, index) => <div className="history-item" key={`${item.created_at}-${index}`}><span className="history-face">{moodOptions.find((option) => option.score === item.score)?.face}</span><span>{new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date(item.created_at))}</span><span className="history-score">{moodOptions.find((option) => option.score === item.score)?.label}</span></div>)}{!history.length && <p className="history-empty">Your check-ins will appear here.</p>}</div>
      </aside>
    </div>
    <div className="support-reminder"><Heart size={15} /> If something feels too big to handle alone, reach out to a trusted person or a school counsellor.</div>
  </section>;
}

function Journal({ profile }: { profile: Profile }) {
  type Entry = { id: string; title: string; content: string; mood: string | null; created_at: string };
  const prompts = [
    { id: "unwind", label: "Unpack", text: "What do you wish someone understood about today?" },
    { id: "bright", label: "Small bright spot", text: "What helped you feel a little more like yourself?" },
    { id: "tomorrow", label: "For tomorrow", text: "What is one small thing you want to make room for tomorrow?" },
  ];
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [prompt, setPrompt] = useState(prompts[0].text);
  const [selectedPath, setSelectedPath] = useState(prompts[0].id);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const draftKey = `gwiza:journal-draft:${profile.id}:${selected?.id ?? "new"}`;
  const [draftReadyKey, setDraftReadyKey] = useState("");
  async function load() {
    const { data, error } = await supabase!.from("diary_entries").select("id,title,content,mood,created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(40);
    if (error) setMessage(error.message);
    else setEntries((data ?? []) as Entry[]);
  }
  useEffect(() => {
    let active = true;
    void load();
    const channel = supabase!.channel(`journal-live-${profile.id}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "diary_entries", filter: `user_id=eq.${profile.id}`,
      }, () => { if (active) void load(); })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setMessage("Live journal updates are temporarily unavailable.");
        }
      });
    const fallbackTimer = window.setInterval(() => { if (active) void load(); }, 45000);
    return () => {
      active = false;
      window.clearInterval(fallbackTimer);
      void supabase!.removeChannel(channel);
    };
  }, [profile.id]);
  useEffect(() => {
    setDraftReadyKey("");
    try {
      const saved = sessionStorage.getItem(draftKey);
      if (saved) {
        const draft = JSON.parse(saved) as { title?: unknown; content?: unknown };
        if (typeof draft.title === "string" && typeof draft.content === "string") {
          setTitle(draft.title);
          setContent(draft.content);
        } else setMessage("A saved journal draft couldn't be restored because its format was invalid.");
      } else {
        setTitle(selected?.title ?? "");
        setContent(selected?.content ?? "");
      }
    } catch (error) {
      setMessage(`Your journal draft couldn't be restored: ${getErrorMessage(error)}`);
      setTitle(selected?.title ?? "");
      setContent(selected?.content ?? "");
    }
    setDraftReadyKey(draftKey);
  }, [draftKey, selected?.id]);
  useEffect(() => {
    if (draftReadyKey !== draftKey) return;
    try {
      if (title || content) sessionStorage.setItem(draftKey, JSON.stringify({ title, content }));
      else sessionStorage.removeItem(draftKey);
    } catch (error) {
      setMessage(`Your journal draft couldn't be saved: ${getErrorMessage(error)}`);
    }
  }, [content, draftKey, draftReadyKey, title]);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content.trim()) { setMessage("Write a few words before saving, or keep this as a quiet draft."); return; }
    setBusy(true);
    try {
      const { data, error } = selected
        ? await supabase!.from("diary_entries").update({ title: title.trim() || "A little reflection", content: content.trim() }).eq("id", selected.id).select("id,title,content,mood,created_at").single()
        : await supabase!.from("diary_entries").insert({ user_id: profile.id, title: title.trim() || "A little reflection", content: content.trim() }).select("id,title,content,mood,created_at").single();
      if (error) { setMessage(error.message); return; }
      try {
        sessionStorage.removeItem(draftKey);
        setMessage("Your reflection is saved, just for you.");
      } catch (error) {
        setMessage(`Your reflection is saved, but its local draft couldn't be cleared: ${getErrorMessage(error)}`);
      }
      setSelected(null); setTitle(""); setContent(""); await load();
      if (data) setSelected(null);
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  function choosePrompt(id: string) {
    const choice = prompts.find((item) => item.id === id);
    if (choice) { setSelectedPath(choice.id); setPrompt(choice.text); }
  }
  function newEntry() {
    if (selected) { setSelected(null); setTitle(""); setContent(""); }
    choosePrompt(prompts[Math.floor(Math.random() * prompts.length)].id);
    setMessage("");
  }
  async function remove(entry: Entry) {
    const { error } = await supabase!.from("diary_entries").delete().eq("id", entry.id);
    if (error) setMessage(error.message);
    else { if (selected?.id === entry.id) newEntry(); await load(); }
  }
  return <section className="content-page"><div className="page-heading"><div><span className="eyebrow">A PRIVATE PLACE TO UNWIND</span><h1>Your journal<span className="heading-period">.</span></h1><p>Write for yourself. Nothing here has to be perfect.</p></div><div className="page-heading-art journal-art"><BookHeart size={24} /></div></div><div className="journal-layout"><div className="journal-editor"><div className="editor-top"><span className="eyebrow">{selected ? "YOUR REFLECTION" : "A NEW PAGE"}</span><button type="button" className="soft-button small-soft-button" onClick={newEntry}><Plus size={14} /> New reflection</button></div>{!selected && <><div className="journal-paths" aria-label="Choose a reflection style">{prompts.map((choice) => <button type="button" key={choice.id} className={`journal-path ${selectedPath === choice.id ? "selected" : ""}`} onClick={() => choosePrompt(choice.id)}>{choice.label}</button>)}</div><div className="journal-prompt"><span>✳ A GENTLE PROMPT</span><p>{prompt}</p><button type="button" onClick={() => choosePrompt(prompts[Math.floor(Math.random() * prompts.length)].id)}>Another prompt <ArrowRight size={12} /></button></div></>}<form onSubmit={(event) => void save(event)}><input className="journal-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Give today a name…" maxLength={80} /><textarea className="journal-writing" value={content} onChange={(event) => setContent(event.target.value)} placeholder="Start anywhere. A moment, a thought, a feeling…" maxLength={10000} /><div className="editor-bottom"><span>{content.trim() ? content.trim().split(/\s+/).length : 0} words · {content.length} / 10,000</span><button className="primary-button" disabled={busy}>{busy ? "Saving…" : "Save reflection"} <Check size={15} /></button></div></form>{message && <p className="inline-feedback" role="status">{message}</p>}<div className="private-foot"><ShieldCheck size={13} /> Your journal is private to your account.</div><small className="draft-status">{draftReadyKey === draftKey && (title || content) ? "Draft saved in this browser tab." : "Drafts stay in this tab while you write."}</small></div><aside className="journal-entries"><div className="entries-heading"><span className="form-caption">PAST REFLECTIONS</span><span>{entries.length}</span></div>{entries.map((entry) => <article className={`entry-card ${selected?.id === entry.id ? "selected" : ""}`} key={entry.id}><button className="entry-open" onClick={() => { setSelected(entry); setTitle(entry.title); setContent(entry.content); setPrompt(""); setMessage(""); }}><span className="entry-date">{new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(entry.created_at))}</span><b data-no-translate>{entry.title}</b><small data-no-translate>{entry.content.slice(0, 86)}{entry.content.length > 86 ? "…" : ""}</small></button><button className="icon-button entry-delete" onClick={() => setConfirmation({ title: "Delete this reflection?", message: "This private journal entry will be permanently deleted. This cannot be undone.", confirmLabel: "Delete reflection", onConfirm: () => void remove(entry) })} aria-label={`Delete ${entry.title}`}><X size={14} /></button></article>)}{!entries.length && <div className="entry-empty"><BookHeart size={18} /><p>Your saved reflections will be here. Just you, and your words.</p></div>}<div className="journal-kindness">You don't need to have it all figured out to begin.</div></aside></div><ConfirmationDialog request={confirmation} onClose={() => setConfirmation(null)} /></section>;
}

function SettingsPage({ profile, session }: { profile: Profile; session: Session }) {
  const [name, setName] = useState(profile.display_name);
  const [school, setSchool] = useState(profile.school ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const { error } = await supabase!.from("profiles").update({ display_name: name.trim(), school: school.trim() || null }).eq("id", profile.id);
    if (error) setMessage(error.message);
    else setMessage("Your profile has been updated.");
    setBusy(false);
  }
  async function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const { error: verifyError } = await supabase!.auth.signInWithPassword({ email: session.user.email!, password: currentPassword });
    if (verifyError) { setMessage("Current password did not match."); setBusy(false); return; }
    const { error } = await supabase!.auth.updateUser({ password: newPassword });
    if (error) setMessage(error.message);
    else { setMessage("Password updated."); setCurrentPassword(""); setNewPassword(""); }
    setBusy(false);
  }
  async function uploadAvatar(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) { setMessage("Choose an image smaller than 5 MB."); return; }
    setAvatarBusy(true);
    const path = `${profile.id}/${crypto.randomUUID()}`;
    const { error: uploadError } = await supabase!.storage.from("avatars").upload(path, file, { upsert: true });
    if (uploadError) { setMessage(uploadError.message); setAvatarBusy(false); return; }
    const { data } = supabase!.storage.from("avatars").getPublicUrl(path);
    const { error } = await supabase!.from("profiles").update({ avatar_url: data.publicUrl }).eq("id", profile.id);
    setMessage(error ? error.message : "Profile photo updated.");
    setAvatarBusy(false);
  }
  return (
    <section className="content-page settings-page">
      <div className="page-heading">
        <div><span className="eyebrow">YOUR ACCOUNT, YOUR CHOICES</span><h1>Profile & settings<span className="heading-period">.</span></h1><p>Keep your account details up to date and choose what works for you.</p></div>
        <div className="page-heading-art"><Settings size={24} /></div>
      </div>
      <div className="settings-layout">
        <div className="settings-card">
          <div className="settings-section-head">
            <div className="avatar avatar-profile">{profile.avatar_url ? <img src={profile.avatar_url} alt="" /> : initials(name)}</div>
            <div><h2>Your profile</h2><p>This is how your community sees you.</p></div>
          </div>
          <label className="soft-button photo-button"><Activity size={14} /> {avatarBusy ? "Uploading…" : "Change profile photo"}<input type="file" accept="image/*" onChange={(event) => void uploadAvatar(event.target.files?.[0])} /></label>
          <form className="settings-form" onSubmit={(event) => void saveProfile(event)}>
            <label>Display name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={70} required /></label>
            <label>Email address<input value={session.user.email ?? ""} readOnly /></label>
            <label>School or community<input value={school} onChange={(event) => setSchool(event.target.value)} placeholder="Optional" maxLength={100} /></label>
            <button className="primary-button" disabled={busy}>{busy ? "Saving…" : "Save profile"} <Check size={15} /></button>
          </form>
        </div>
        <div className="settings-card">
          <div className="settings-section-head">
            <div className="settings-icon"><ShieldCheck size={18} /></div>
            <div><h2>Account security</h2><p>Use a unique password that you don't share.</p></div>
          </div>
          <form className="settings-form" onSubmit={(event) => void changePassword(event)}>
            <label>Current password<div className="password-wrap"><input type={showCurrentPassword ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /><button type="button" className="password-toggle" onClick={() => setShowCurrentPassword(!showCurrentPassword)} aria-label={showCurrentPassword ? "Hide current password" : "Show current password"}>{showCurrentPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></label>
            <label>New password<div className="password-wrap"><input type={showNewPassword ? "text" : "password"} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={8} required /><button type="button" className="password-toggle" onClick={() => setShowNewPassword(!showNewPassword)} aria-label={showNewPassword ? "Hide new password" : "Show new password"}>{showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></label>
            <button className="soft-button" disabled={busy}>Update password <ArrowRight size={14} /></button>
          </form>
        </div>
      </div>
      {message && <div className="form-message success" role="status">{message}</div>}
    </section>
  );
}

function AdminPortal({ language, onToggleLanguage }: { language: Language; onToggleLanguage: () => void }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [schools, setSchools] = useState<{ id: string; name: string; nesa_code: string | null; registered_user_id: string | null; pending_user_id: string | null; pending_email: string | null }[]>([]);
  const [systemMetrics, setSystemMetrics] = useState<SchoolMetrics>({});
  const [sessionStatuses, setSessionStatuses] = useState<Record<string, number>>({});
  const [memberSearch, setMemberSearch] = useState("");
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [deletingSchoolId, setDeletingSchoolId] = useState<string | null>(null);
  const [reviewingSchoolId, setReviewingSchoolId] = useState<string | null>(null);
  const [moods, setMoods] = useState<{
    school: string;
    checkin_count: number | null;
    average_score: number | null;
    score_1: number | null;
    score_2: number | null;
    score_3: number | null;
    score_4: number | null;
    score_5: number | null;
  }[]>([]);
  const [psychologistName, setPsychologistName] = useState("");
  const [psychologistEmail, setPsychologistEmail] = useState("");
  const [psychologistPassword, setPsychologistPassword] = useState("");
  const [paymentPsychologistId, setPaymentPsychologistId] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentPeriod, setPaymentPeriod] = useState(localDateString().slice(0, 7));
  const [filterSchool, setFilterSchool] = useState("all");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const [period, setPeriod] = useState(30);
  const [adminTab, setAdminTab] = useState<"overview" | "schools" | "care" | "community">("overview");
  const moodSchoolNames = useMemo(() => moods.map((item) => item.school).sort(), [moods]);
  const filteredMoods = useMemo(() => moods.filter((item) => filterSchool === "all" || item.school === filterSchool), [moods, filterSchool]);
  const filteredProfiles = useMemo(() => {
    const query = memberSearch.trim().toLowerCase();
    return query
      ? profiles.filter((person) => `${person.display_name} ${person.school ?? ""} ${person.role}`.toLowerCase().includes(query))
      : profiles;
  }, [profiles, memberSearch]);
  const checkinCount = filteredMoods.reduce((sum, item) => sum + Number(item.checkin_count), 0);
  const average = checkinCount
    ? filteredMoods.reduce((sum, item) => sum + Number(item.average_score) * Number(item.checkin_count), 0) / checkinCount
    : 0;
  const moodCounts = [1, 2, 3, 4, 5].map((score) => filteredMoods.reduce((sum, item) => sum + Number(item[`score_${score}` as keyof typeof item] ?? 0), 0));
  const moodTotal = moodCounts.reduce((sum, count) => sum + count, 0);
  const pieColors = ["#e38e82", "#e6b07f", "#dec56f", "#a6bf78", "#64b982"];
  let pieStart = 0;
  const pieGradient = moodTotal
    ? `conic-gradient(${moodCounts.map((count, index) => {
      const start = pieStart;
      pieStart += (count / moodTotal) * 360;
      return `${pieColors[index]} ${start}deg ${pieStart}deg`;
    }).join(", ")})`
    : "conic-gradient(var(--line) 0deg 360deg)";
  const load = useCallback(async () => {
    try {
      const [{ data: profileData, error: profileError }, { data: moodData, error: moodError }, { data: schoolData, error: schoolError }, { data: metricsData, error: metricsError }, { data: sessionData, error: sessionError }] = await Promise.all([
        supabase!.from("profiles").select("id,display_name,role,school,school_id,avatar_url,created_at").order("created_at", { ascending: false }).limit(1000),
        supabase!.rpc("admin_school_mood_summary", { days_back: period }),
        supabase!.from("schools").select("id,name,nesa_code,registered_user_id,pending_user_id,pending_email").order("name"),
        supabase!.rpc("school_dashboard_metrics", { days_back: period }),
        supabase!.from("care_appointments").select("status"),
      ]);
      if (profileError) setMessage(profileError.message);
      else setProfiles((profileData ?? []) as Profile[]);
      if (moodError) setMessage(moodError.message);
      else setMoods((moodData ?? []) as typeof moods);
      if (schoolError) setMessage(schoolError.message);
      else setSchools((schoolData ?? []) as typeof schools);
      if (metricsError) setMessage(metricsError.message);
      else setSystemMetrics(Object.fromEntries((metricsData ?? []).map((item: { metric: string; value: number }) => [item.metric, Number(item.value)])));
      if (sessionError) setMessage(sessionError.message);
      else setSessionStatuses(Object.fromEntries(["requested", "confirmed", "completed", "declined"].map((status) => [
        status, (sessionData ?? []).filter((item: { status: string }) => item.status === status).length,
      ])));
    } catch (error) {
      setMessage(`Administrator data could not be refreshed: ${getErrorMessage(error)}`);
    }
  }, [period]);
  useEffect(() => {
    void load();
    let active = true;
    const channel = supabase!.channel("admin-live-updates")
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => { if (active) void load(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "schools" }, () => { if (active) void load(); })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setMessage("Live administrator updates are temporarily unavailable; reports will refresh periodically.");
        }
      });
    const fallbackTimer = window.setInterval(() => { if (active) void load(); }, 30000);
    return () => {
      active = false;
      window.clearInterval(fallbackTimer);
      void supabase!.removeChannel(channel);
    };
  }, [load]);
  async function createPsychologist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await authenticatedFetch("/api/admin/create-psychologist", {
        displayName: psychologistName.trim(), email: psychologistEmail.trim(), password: psychologistPassword,
      });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "The psychologist account could not be created.");
      setPsychologistName(""); setPsychologistEmail(""); setPsychologistPassword("");
      setMessage("Psychologist account created. Give the login details to them privately; they can update their profile and password after signing in.");
      await load();
    } catch (error) {
      setMessage(`Psychologist account creation failed: ${getErrorMessage(error)}`);
    } finally { setBusy(false); }
  }
  async function deleteUser(person: Profile) {
    setDeletingUserId(person.id);
    setMessage("");
    try {
      const response = await authenticatedFetch("/api/admin/delete-user", { userId: person.id });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "The account could not be permanently deleted.");
      setMessage(`${person.display_name} and their account data were permanently deleted.`);
      await load();
    } catch (error) {
      setMessage(`Account deletion failed: ${getErrorMessage(error)}`);
    } finally {
      setDeletingUserId(null);
    }
  }
  async function deleteSchool(school: typeof schools[number]) {
    setDeletingSchoolId(school.id);
    try {
      const response = await authenticatedFetch("/api/admin/delete-school", { schoolId: school.id, confirmationName: school.name });
      const result = await response.json().catch(() => null) as { error?: string; deletedAccounts?: number } | null;
      if (!response.ok) throw new Error(result?.error ?? "The school could not be deleted.");
      setMessage(`${school.name} and ${result?.deletedAccounts ?? 0} associated account(s) were permanently deleted.`);
      await load();
    } catch (error) {
      setMessage(`School deletion failed: ${getErrorMessage(error)}`);
    } finally { setDeletingSchoolId(null); }
  }
  async function reviewSchool(school: typeof schools[number], action: "approve" | "reject") {
    setReviewingSchoolId(school.id);
    try {
      const response = await authenticatedFetch("/api/admin/review-school-registration", { schoolId: school.id, action });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "The school request could not be reviewed.");
      setMessage(action === "approve"
        ? `${school.name} approved. The school can now sign in with its chosen credentials.`
        : `${school.name}'s request and pending account were removed.`);
      await load();
    } catch (error) {
      setMessage(`School request review failed: ${getErrorMessage(error)}`);
    } finally { setReviewingSchoolId(null); }
  }
  async function addPayment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!paymentPsychologistId || !paymentAmount || !paymentPeriod) return;
    setBusy(true);
    const [year, month] = paymentPeriod.split("-").map(Number);
    const periodStart = `${paymentPeriod}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const periodEnd = `${paymentPeriod}-${String(lastDay).padStart(2, "0")}`;
    const { error } = await supabase!.from("psychologist_payments").insert({
      psychologist_id: paymentPsychologistId,
      period_start: periodStart,
      period_end: periodEnd,
      amount: Number(paymentAmount),
      currency: "RWF",
      status: "pending",
    });
    if (error) setMessage(`Payment record could not be created: ${error.message}`);
    else { setPaymentAmount(""); setMessage("Monthly payment record added."); }
    setBusy(false);
  }
  return (
    <section className="content-page admin-page">
      <div className="page-heading admin-heading">
        <div><span className="eyebrow"><ShieldCheck size={13} /> ADMINISTRATOR WORKSPACE</span><h1>System overview<span className="heading-period">.</span></h1><p>Manage schools, accounts, and care activity.</p></div>
        <LanguageToggle language={language} onToggle={onToggleLanguage} />
      </div>
      {message && <div className="form-message success" role="status">{message}</div>}
      <nav className="admin-tabs" aria-label="Administrator sections">
        {([
          ["overview", "Overview", LayoutDashboard],
          ["schools", "Schools", ShieldCheck],
          ["care", "Care team", Heart],
          ["community", "Community", Users],
        ] as const).map(([key, label, Icon]) => <button key={key} type="button" className={adminTab === key ? "active" : ""} onClick={() => setAdminTab(key)}>
          <Icon size={15} />{label}{key === "schools" && schools.some((school) => school.pending_user_id) && <span>{schools.filter((school) => school.pending_user_id).length}</span>}
        </button>)}
      </nav>
      <div className={`admin-metrics ${adminTab === "overview" ? "" : "admin-section-hidden"}`}>
        <article><span>PARTICIPATING SCHOOLS</span><b>{schools.length}</b><small>{schools.filter((school) => school.registered_user_id).length} registered · {schools.filter((school) => school.pending_user_id).length} awaiting review</small></article>
        <article><span>PSYCHOLOGISTS</span><b>{profiles.filter((person) => person.role === "psychologist").length}</b><small>Verified practitioners</small></article>
        <article><span>STUDENTS</span><b>{profiles.filter((person) => person.role === "student").length}</b><small>School-created accounts</small></article>
        <article><span>SESSION REQUESTS</span><b>{systemMetrics.appointments ?? 0}</b><small>{sessionStatuses.requested ?? 0} waiting · {sessionStatuses.completed ?? 0} completed</small></article>
        <article><span>DAILY REFLECTIONS</span><b>{systemMetrics.reflections ?? 0}</b><small>Past {period} days</small></article>
        <article><span>REPORTED CHECK-INS</span><b>{checkinCount}</b><small>Privacy suppression applied</small></article>
        <article><span>AVERAGE MOOD</span><b>{checkinCount && Number.isFinite(average) ? `${average.toFixed(1)} / 5` : "—"}</b><small>Reported responses only</small></article>
      </div>
      <div className="admin-grid">
        <section className={`admin-card report-card ${adminTab === "overview" ? "" : "admin-section-hidden"}`}>
          <div className="admin-card-heading">
            <div><span className="eyebrow">WELLBEING OVERVIEW</span><h2>Student check-ins</h2></div>
            <div className="report-controls">
              <select aria-label="Report period" value={period} onChange={(event) => setPeriod(Number(event.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select>
              <select aria-label="Filter by school" value={filterSchool} onChange={(event) => setFilterSchool(event.target.value)}><option value="all">All schools</option>{moodSchoolNames.map((school) => <option key={school} value={school}>{school}</option>)}</select>
            </div>
          </div>
          <div className="chart-summary"><span>{filterSchool === "all" ? "All participating schools" : filterSchool}</span><small>Anonymous aggregate · last {period} days · schools with at least 5 participating members</small></div>
          <div className="report-visuals">
            <div className="mood-chart" role="img" aria-label="Aggregated mood ratings. Small categories are suppressed for privacy.">
              {moodCounts.map((count, index) => <div className="chart-column" key={index}><div className="bar-outer"><div className={`bar bar-${index + 1}`} style={{ height: `${count ? Math.max(8, (count / Math.max(...moodCounts, 1)) * 100) : 0}%` }} /><span className="bar-count">{count || ""}</span></div><span className="bar-label">{moodOptions[index].face} {moodOptions[index].label}</span></div>)}
            </div>
            <div className="pie-summary"><div className="mood-pie" role="img" aria-label={`Mood distribution chart based on ${moodTotal} unmasked responses.`} style={{ background: pieGradient }}><span>{moodTotal}</span></div><small>Visible responses</small></div>
          </div>
          <div className="report-disclaimer"><ShieldCheck size={14} /> Individual check-ins, notes, and schools with fewer than five participants are excluded. When any mood category has fewer than five responses, its school total and average are also hidden.</div>
          <div className="report-table">
            <div className="report-table-head"><span>SCHOOL</span><span>CHECK-INS</span><span>AVERAGE MOOD</span></div>
            {(filterSchool === "all" ? filteredMoods : filteredMoods.filter((item) => item.school === filterSchool)).map((item) => <div className="report-table-row" key={item.school}><span>{item.school}</span><span>{item.checkin_count ?? "Suppressed"}</span><span>{item.average_score == null ? "Suppressed" : `${Number(item.average_score).toFixed(1)} / 5`}</span></div>)}
            {!filteredMoods.length && <div className="subtle-empty">School results appear after at least five people from a school have checked in during this period.</div>}
          </div>
        </section>
        <section className={`admin-card invite-card ${adminTab === "care" ? "" : "admin-section-hidden"}`}>
          <div className="admin-card-heading"><div><span className="eyebrow">VERIFIED SUPPORT</span><h2>Create a psychologist account</h2></div><div className="settings-icon"><ShieldCheck size={17} /></div></div>
          <p>Only create accounts for professionals you personally verify. Give their temporary credentials to them in person or through another trusted channel.</p>
          <form className="invite-form" onSubmit={(event) => void createPsychologist(event)}>
            <label>Psychologist full name<input value={psychologistName} onChange={(event) => setPsychologistName(event.target.value)} required maxLength={70} /></label>
            <label>Account email<input type="email" value={psychologistEmail} onChange={(event) => setPsychologistEmail(event.target.value)} required /></label>
            <label>Temporary password<input value={psychologistPassword} onChange={(event) => setPsychologistPassword(event.target.value)} minLength={8} maxLength={256} required /></label>
            <button className="primary-button" disabled={busy}>{busy ? "Creating…" : "Create verified account"} <Plus size={15} /></button>
          </form>
          <div className="psychologist-roster">
            <span className="form-caption">VERIFIED PROFESSIONALS · {profiles.filter((person) => person.role === "psychologist").length}</span>
            {profiles.filter((person) => person.role === "psychologist").map((person) => <div className="invite-row" key={person.id}><div><b>{person.display_name}</b><small>Verified psychologist</small></div><button className="soft-button danger-action" disabled={deletingUserId !== null} onClick={() => setConfirmation({ title: "Permanently delete this psychologist?", message: `${person.display_name}'s account, sessions, availability and payment records will be permanently deleted.`, confirmLabel: "Delete psychologist", onConfirm: () => void deleteUser(person) })}><Trash2 size={12} /> Delete</button></div>)}
            {!profiles.some((person) => person.role === "psychologist") && <div className="subtle-empty">No verified psychologists yet.</div>}
          </div>
        </section>
      </div>
      <section className={`admin-card school-admin-list ${adminTab === "schools" ? "" : "admin-section-hidden"}`}>
        <div className="admin-card-heading"><div><span className="eyebrow">PARTICIPATING SCHOOLS</span><h2>School accounts</h2><p>Verify requests using a known school contact before approving. No email code is sent.</p></div><span className="members-count">{schools.length} schools</span></div>
        <div className="school-roster">{schools.map((school) => {
          const studentCount = profiles.filter((person) => person.school_id === school.id && person.role === "student").length;
          return <div className="school-roster-row" key={school.id}><div><b>{school.name}</b><small>{school.nesa_code ? `NESA ${school.nesa_code}` : "School code not confirmed"} · {school.registered_user_id ? "Registered" : school.pending_user_id ? `Awaiting review · ${school.pending_email ?? "email unavailable"}` : "Not registered"} · {studentCount} students</small></div>
            {school.pending_user_id && <div className="school-review-actions">
              <button className="soft-button" disabled={reviewingSchoolId !== null} onClick={() => void reviewSchool(school, "approve")}>{reviewingSchoolId === school.id ? "Approving…" : "Approve"}</button>
              <button className="soft-button danger-action" disabled={reviewingSchoolId !== null} onClick={() => setConfirmation({ title: "Reject this school request?", message: `${school.name}'s pending login account will be permanently deleted. Verify the request using a known school contact before approving it.`, confirmLabel: reviewingSchoolId === school.id ? "Removing…" : "Reject request", onConfirm: () => void reviewSchool(school, "reject") })}>Reject</button>
            </div>}
            {school.registered_user_id && <div className="school-danger-zone">
              <div className="school-danger-copy"><span><TriangleAlert size={12} /> DANGER ZONE</span><small>Irreversibly remove this school and its linked accounts and data.</small></div>
              <button type="button" className="school-danger-button" disabled={deletingSchoolId !== null} onClick={() => setConfirmation({ title: "Danger zone: delete this school?", message: `${school.name}, its school login, all student accounts, chats, journals, check-ins and reflections will be permanently removed. This cannot be undone.`, confirmationText: school.name, confirmLabel: deletingSchoolId === school.id ? "Deleting…" : "Permanently delete school", onConfirm: () => void deleteSchool(school) })}><Trash2 size={13} /> {deletingSchoolId === school.id ? "Deleting…" : "Delete school"}</button>
            </div>}
          </div>;
        })}</div>
      </section>
      <section className={`admin-card admin-session-chart ${adminTab === "care" ? "" : "admin-section-hidden"}`}><div className="admin-card-heading"><div><span className="eyebrow">CARE ACTIVITY · LAST {period} DAYS</span><h2>Session pipeline</h2></div><div className="settings-icon"><CalendarDays size={17} /></div></div>
        <div className="psych-horizontal-chart">
          {[["New requests", sessionStatuses.requested ?? 0, "#e29c3e"], ["Confirmed", sessionStatuses.confirmed ?? 0, "#328dd3"], ["Completed", sessionStatuses.completed ?? 0, "#39ae7d"], ["Declined", sessionStatuses.declined ?? 0, "#a477df"]].map(([label, value, color]) => <div className="psych-chart-row" key={label as string}><span>{label}</span><div><i style={{ width: `${Number(value) / Math.max(...Object.values(sessionStatuses), 1) * 100}%`, background: color as string }} /></div><b>{value}</b></div>)}
        </div>
        <div className="school-roster">{schools.map((school, index) => {
          const count = profiles.filter((person) => person.school_id === school.id && person.role === "student").length;
          const color = ["#2583d8", "#33ae83", "#aa72df", "#ec9c42", "#e36c83"][index % 5];
          return <div className="school-roster-row" key={school.id}><div><b>{school.name}</b><small>{count} enrolled · {school.registered_user_id ? "Registered school" : "Awaiting registration"}</small></div><span className="school-enrollment-bar"><i style={{ width: `${count / Math.max(...schools.map((item) => profiles.filter((person) => person.school_id === item.id && person.role === "student").length), 1) * 100}%`, background: color }} /></span></div>;
        })}</div>
      </section>
      <div className={adminTab === "care" ? "" : "admin-section-hidden"}><AdminBookingPanel profiles={profiles} onNotice={setMessage} /></div>
      <section className={`admin-card payment-admin ${adminTab === "care" ? "" : "admin-section-hidden"}`}>
        <div className="admin-card-heading"><div><span className="eyebrow">PAYROLL</span><h2>Record monthly psychologist payment</h2></div><div className="settings-icon"><FileDown size={17} /></div></div>
        <form className="payment-admin-form" onSubmit={(event) => void addPayment(event)}>
          <label>Psychologist<select value={paymentPsychologistId} onChange={(event) => setPaymentPsychologistId(event.target.value)} required><option value="">Choose psychologist</option>{profiles.filter((person) => person.role === "psychologist").map((person) => <option value={person.id} key={person.id}>{person.display_name}</option>)}</select></label>
          <label>Month<input type="month" value={paymentPeriod} onChange={(event) => setPaymentPeriod(event.target.value)} required /></label>
          <label>Amount (RWF)<input type="number" min="0" step="1" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} required /></label>
          <button className="primary-button" disabled={busy}>Add payment record</button>
        </form>
      </section>
      <section className={`admin-card member-admin ${adminTab === "community" ? "" : "admin-section-hidden"}`}>
        <div className="admin-card-heading"><div><span className="eyebrow">COMMUNITY CARE</span><h2>Members</h2></div><span className="members-count">{profiles.length} accounts</span></div>
        <label className="member-search">Search members<input type="search" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="Name, school, or role" /></label>
        <div className="member-table">{filteredProfiles.map((person) => <div className="member-table-row" key={person.id}><span className="avatar avatar-mini">{initials(person.display_name)}</span><div><b data-no-translate>{person.display_name}</b><small>{person.school ? <span data-no-translate>{person.school}</span> : roleLabel(person.role)}</small></div><span className="admin-role-pill">{roleLabel(person.role)}</span>{person.role !== "admin" && person.role !== "school" && <button type="button" className="soft-button danger-action member-delete" disabled={deletingUserId !== null} onClick={() => setConfirmation({ title: "Permanently delete this account?", message: `${person.display_name}'s account and associated profile, messages, journals, check-ins, sessions, memberships, and photos will be permanently deleted. This cannot be undone.`, confirmLabel: deletingUserId === person.id ? "Deleting…" : "Delete permanently", onConfirm: () => void deleteUser(person) })} aria-label={`Permanently delete ${person.display_name}`}><Trash2 size={12} />{deletingUserId === person.id ? "Deleting…" : "Delete"}</button>}{person.role === "school" && <small className="school-delete-hint">Use the school Danger Zone above</small>}</div>)}{!filteredProfiles.length && <p className="member-more">No community members match that search.</p>}</div>
      </section>
      <div className={adminTab === "community" ? "" : "admin-section-hidden"}><AdminGroupManager profiles={profiles} onNotice={setMessage} /></div>
      {adminTab === "overview" && <p className="admin-footnote"><ShieldCheck size={13} /> Reports are printed as PDF using your browser's print dialogue. Mood categories and school results with fewer than five responses are suppressed.</p>}
      <ConfirmationDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </section>
  );
}

function AdminBookingPanel({ profiles, onNotice }: { profiles: Profile[]; onNotice: (message: string) => void }) {
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [psychologists, setPsychologists] = useState<Map<string, Profile>>(new Map());
  const [studentId, setStudentId] = useState("");
  const [messageBySlot, setMessageBySlot] = useState<Record<string, string>>({});
  const [busySlot, setBusySlot] = useState("");
  const students = profiles.filter((person) => person.role === "student" && person.school_id);

  const load = useCallback(async () => {
    const { data, error } = await supabase!.from("psychologist_availability")
      .select("id,psychologist_id,starts_at,ends_at,is_open")
      .eq("is_open", true).gt("starts_at", new Date().toISOString()).order("starts_at").limit(100);
    if (error) { onNotice(`Available session times could not be loaded: ${error.message}`); return; }
    const rows = (data ?? []) as AvailabilitySlot[];
    setSlots(rows);
    const ids = [...new Set(rows.map((slot) => slot.psychologist_id))];
    if (ids.length) {
      const { data: people, error: peopleError } = await supabase!.from("profiles")
        .select("id,display_name,role,school,school_id,avatar_url,created_at").in("id", ids);
      if (peopleError) onNotice(`Psychologist names could not be loaded: ${peopleError.message}`);
      else setPsychologists(new Map(((people ?? []) as Profile[]).map((person) => [person.id, person])));
    } else setPsychologists(new Map());
  }, [onNotice]);
  useEffect(() => { void load(); }, [load]);

  async function book(slot: AvailabilitySlot) {
    if (!studentId) { onNotice("Choose a student before booking a session."); return; }
    setBusySlot(slot.id);
    const { error } = await supabase!.rpc("book_psychologist_session", {
      target_slot_id: slot.id,
      request_message: messageBySlot[slot.id]?.trim() || null,
      target_student_id: studentId,
    });
    if (error) onNotice(`Session could not be booked: ${error.message}`);
    else {
      onNotice("Session requested for the selected student. The psychologist can now respond and chat with them.");
      setMessageBySlot((current) => ({ ...current, [slot.id]: "" }));
      await load();
    }
    setBusySlot("");
  }

  return <section className="admin-card admin-booking">
    <div className="admin-card-heading"><div><span className="eyebrow">CARE COORDINATION</span><h2>Book a session for a student</h2></div><div className="settings-icon"><CalendarDays size={17} /></div></div>
    <p>As administrator, choose a school student and an available psychologist time. The request and private chat will be linked to that student.</p>
    <label className="admin-booking-student">Student<select value={studentId} onChange={(event) => setStudentId(event.target.value)}><option value="">Choose a student</option>{students.map((student) => <option value={student.id} key={student.id}>{student.display_name} · {student.school || "School"}</option>)}</select></label>
    <div className="appointment-slots">{slots.map((slot) => <article className="appointment-slot" key={slot.id}>
      <div className="appointment-slot-date"><CalendarDays size={17} /><span>{formatSessionDate(slot.starts_at)}</span></div>
      <b>{psychologists.get(slot.psychologist_id)?.display_name || "Verified psychologist"}</b>
      <small>{Math.round((new Date(slot.ends_at).getTime() - new Date(slot.starts_at).getTime()) / 60_000)} min</small>
      <label>Optional note<textarea value={messageBySlot[slot.id] ?? ""} onChange={(event) => setMessageBySlot((current) => ({ ...current, [slot.id]: event.target.value }))} maxLength={1000} rows={2} placeholder="Context for the psychologist" /></label>
      <button className="primary-button" disabled={!studentId || busySlot !== ""} onClick={() => void book(slot)}>{busySlot === slot.id ? "Sending request…" : "Book for student"} <ArrowRight size={14} /></button>
    </article>)}
      {!slots.length && <div className="subtle-empty">No open psychologist times are available yet.</div>}
      {!students.length && <div className="subtle-empty">Student accounts will appear here after participating schools add them.</div>}
    </div>
  </section>;
}

function AdminGroupManager({ profiles, onNotice }: { profiles: Profile[]; onNotice: (message: string) => void }) {
  const [groups, setGroups] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [members, setMembers] = useState<{ user_id: string; display_name: string | null }[]>([]);
  const [newMember, setNewMember] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);

  const loadGroups = useCallback(async () => {
    const { data, error } = await supabase!.from("conversations").select("*").in("kind", ["group", "anonymous"]).order("created_at", { ascending: false });
    if (error) onNotice(error.message);
    else {
      const nextGroups = (data ?? []) as Conversation[];
      setGroups(nextGroups);
      setSelected((current) => {
        if (!current) return current;
        const latest = nextGroups.find((group) => group.id === current.id);
        if (!latest) return null;
        return latest.title === current.title ? current : latest;
      });
    }
  }, [onNotice]);
  const loadMembers = useCallback(async (group: Conversation) => {
    const { data, error } = await supabase!.from("conversation_members").select("user_id,display_name").eq("conversation_id", group.id);
    if (error) onNotice(error.message);
    else setMembers((data ?? []) as typeof members);
  }, [onNotice]);
  useEffect(() => { void loadGroups(); }, [loadGroups]);
  useEffect(() => {
    if (selected) { setNewTitle(selected.title ?? ""); void loadMembers(selected); }
  }, [loadMembers, selected?.id, selected?.title]);
  useEffect(() => {
    let active = true;
    let refreshTimeout = 0;
    const refreshGroups = () => {
      window.clearTimeout(refreshTimeout);
      refreshTimeout = window.setTimeout(() => {
        if (!active) return;
        void loadGroups();
        if (selected) void loadMembers(selected);
      }, 180);
    };
    const channel = supabase!.channel("admin-group-live-updates")
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, refreshGroups)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_members" }, refreshGroups)
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          onNotice("Live group updates are temporarily unavailable.");
        }
      });
    const fallbackTimer = window.setInterval(() => {
      if (active) {
        void loadGroups();
        if (selected) void loadMembers(selected);
      }
    }, 45000);
    return () => {
      active = false;
      window.clearTimeout(refreshTimeout);
      window.clearInterval(fallbackTimer);
      void supabase!.removeChannel(channel);
    };
  }, [loadGroups, loadMembers, onNotice, selected]);

  async function saveTitle() {
    if (!selected || !newTitle.trim()) return;
    const { error } = await supabase!.from("conversations").update({ title: newTitle.trim() }).eq("id", selected.id);
    if (error) onNotice(error.message);
    else { onNotice("Group title updated."); await loadGroups(); }
  }
  async function addMember() {
    if (!selected || !newMember) return;
    setBusy(true);
    const displayName = selected.kind === "anonymous" ? `Quiet friend ${Math.floor(1000 + Math.random() * 9000)}` : null;
    const { error } = await supabase!.from("conversation_members").insert({
      conversation_id: selected.id, user_id: newMember, display_name: displayName,
    });
    if (error) onNotice(error.message);
    else { setNewMember(""); await loadMembers(selected); }
    setBusy(false);
  }
  async function removeMember(userId: string) {
    if (!selected) return;
    const { error } = await supabase!.from("conversation_members").delete().eq("conversation_id", selected.id).eq("user_id", userId);
    if (error) onNotice(error.message);
    else await loadMembers(selected);
  }
  async function clearMessages() {
    if (!selected) return;
    const { error } = await supabase!.from("messages").delete().eq("conversation_id", selected.id);
    if (error) onNotice(error.message);
    else onNotice("Messages deleted from this circle.");
  }
  async function deleteGroup() {
    if (!selected || selected.kind === "anonymous") return;
    const { error } = await supabase!.from("conversations").delete().eq("id", selected.id);
    if (error) onNotice(error.message);
    else { setSelected(null); setMembers([]); await loadGroups(); }
  }

  return (
    <section className="admin-card member-admin">
      <div className="admin-card-heading"><div><span className="eyebrow">GROUP OVERSIGHT</span><h2>Circles & moderation</h2></div><span className="members-count">{groups.length} groups</span></div>
      <div className="group-admin-layout">
        <div className="group-admin-list">
          {groups.map((group) => (
            <button key={group.id} className={`group-admin-row ${selected?.id === group.id ? "selected" : ""}`} onClick={() => setSelected(group)}>
              <span className="conversation-avatar">{group.kind === "anonymous" ? <ShieldCheck size={15} /> : <Users size={15} />}</span>
              <span><b>{group.title || "Support group"}</b><small>{group.kind === "anonymous" ? "Anonymous circle · protected" : "Member group"}</small></span>
            </button>
          ))}
          {!groups.length && <div className="subtle-empty">No support groups are available.</div>}
        </div>
        {selected ? (
          <div className="group-admin-details">
            <div className="group-title-edit"><input value={newTitle} onChange={(event) => setNewTitle(event.target.value)} maxLength={70} aria-label="Group name" readOnly={selected.kind === "anonymous"} />{selected.kind !== "anonymous" && <button className="soft-button" onClick={() => void saveTitle()}>Save name</button>}</div>
            <div className="group-admin-actions"><span className="form-caption">{members.length} MEMBERS</span><button className="soft-button danger-action" onClick={() => setConfirmation({ title: "Delete all messages?", message: "Every message in this circle will be permanently deleted.", confirmLabel: "Delete messages", onConfirm: () => void clearMessages() })}>Clear messages</button>{selected.kind !== "anonymous" && <button className="soft-button danger-action" onClick={() => setConfirmation({ title: "Delete this group?", message: `“${selected.title ?? "Support group"}” and all its messages will be permanently deleted.`, confirmLabel: "Delete group", onConfirm: () => void deleteGroup() })}>Delete group</button>}</div>
            <div className="group-add-member"><select value={newMember} onChange={(event) => setNewMember(event.target.value)} aria-label="Add a member"><option value="">Select a community member</option>{profiles.filter((person) => !members.some((member) => member.user_id === person.id)).map((person) => <option key={person.id} value={person.id}>{person.display_name}</option>)}</select><button className="soft-button" disabled={!newMember || busy} onClick={() => void addMember()}><Plus size={13} /> Add</button></div>
            <div className="group-member-list">{members.map((member) => {
              const person = profiles.find((item) => item.id === member.user_id);
              const label = selected.kind === "anonymous" ? member.display_name || "Quiet friend" : person?.display_name || "Community member";
              return <div className="group-member-row" key={member.user_id}><span className="avatar avatar-mini">{initials(label)}</span><span>{label}{selected.kind !== "anonymous" && person?.role === "psychologist" && <small> · Psychologist</small>}</span><button className="icon-button" onClick={() => setConfirmation({ title: "Remove this member?", message: `${label} will no longer have access to this circle.`, confirmLabel: "Remove member", onConfirm: () => void removeMember(member.user_id) })} aria-label={`Remove ${label}`}><X size={14} /></button></div>;
            })}</div>
          </div>
        ) : <div className="group-admin-placeholder">Choose a group to review its members or moderate its messages.</div>}
        <ConfirmationDialog request={confirmation} onClose={() => setConfirmation(null)} />
      </div>
    </section>
  );
}
