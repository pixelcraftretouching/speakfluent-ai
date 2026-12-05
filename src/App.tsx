import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  BookOpen,
  Headphones,
  History,
  Home,
  Loader2,
  Menu,
  Mic,
  Moon,
  Settings,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type { DashboardSummary, NavSection, UserSettings } from '../shared/types';
import { apiFetch, setAuthToken, setUnauthorizedHandler } from './lib/api';
import { AuthGate } from './components/AuthGate';
import { OfflineBanner } from './components/OfflineBanner';
import { PWAInstallButton } from './components/PWAInstallButton';
import { HomeDashboard } from './components/HomeDashboard';
import { SpeakingCoach } from './components/SpeakingCoach';
import { GrammarCenter } from './components/GrammarCenter';
import { VocabularyBuilder } from './components/VocabularyBuilder';
import { ListeningPractice } from './components/ListeningPractice';
import { WeeklyTestCenter } from './components/WeeklyTestCenter';
import { ProgressAnalytics } from './components/ProgressAnalytics';
import { LearningHistory } from './components/LearningHistory';
import { SettingsView } from './components/SettingsView';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'speaking', label: 'AI Speaking', icon: Mic },
  { id: 'grammar', label: 'Grammar', icon: BookOpen },
  { id: 'vocabulary', label: 'Vocabulary', icon: Sparkles },
  { id: 'listening', label: 'Listening', icon: Headphones },
  { id: 'test', label: 'Weekly Test', icon: Award },
  { id: 'progress', label: 'My Progress', icon: BarChart3 },
  { id: 'history', label: 'Learning History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [authStatus, setAuthStatus] = useState<{
    checked: boolean;
    configured: boolean;
    usingEnv: boolean;
    emailLoginEnabled: boolean;
    emailLoginReady: boolean;
    authenticated: boolean;
  }>({
    checked: false,
    configured: true,
    usingEnv: false,
    emailLoginEnabled: false,
    emailLoginReady: false,
    authenticated: false,
  });

  const [section, setSection] = useState<NavSection>('home');
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  const syncTheme = useCallback((mode: 'light' | 'dark') => {
    setTheme(mode);
    if (mode === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthStatus((prev) => ({ ...prev, authenticated: false }));
    });

    fetch('/api/auth/status')
      .then((r) => r.json())
      .then(
        (data: {
          configured: boolean;
          usingEnv: boolean;
          emailLoginEnabled: boolean;
          emailLoginReady: boolean;
        }) => {
          setAuthStatus({
            checked: true,
            configured: data.configured,
            usingEnv: data.usingEnv,
            emailLoginEnabled: data.emailLoginEnabled,
            emailLoginReady: data.emailLoginReady,
            authenticated: false,
          });
        }
      )
      .catch(() => {
        setAuthStatus({
          checked: true,
          configured: true,
          usingEnv: false,
          emailLoginEnabled: false,
          emailLoginReady: false,
          authenticated: false,
        });
      });
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<DashboardSummary>('/api/dashboard', { cacheKey: 'dashboard_summary' });
      setSummary(data);
      syncTheme(data.settings.theme);
    } catch {
      // Handled gracefully by AuthGate or offline cache
    } finally {
      setLoading(false);
    }
  }, [syncTheme]);

  useEffect(() => {
    if (authStatus.authenticated) {
      void loadDashboard();
    }
  }, [authStatus.authenticated, loadDashboard]);

  const toggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    syncTheme(next);
    if (summary) {
      try {
        const updated = await apiFetch<UserSettings>('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({ theme: next }),
        });
        setSummary((prev) => (prev ? { ...prev, settings: updated } : prev));
      } catch {
        // Offline theme switch still works locally
      }
    }
  };

  const handleNavigate = (next: NavSection) => {
    setSection(next);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!authStatus.checked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <AuthGate
        configured={authStatus.configured}
        usingEnv={authStatus.usingEnv}
        emailLoginEnabled={authStatus.emailLoginEnabled}
        emailLoginReady={authStatus.emailLoginReady}
        onAuthenticated={() =>
          setAuthStatus((prev) => ({ ...prev, configured: true, authenticated: true }))
        }
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <OfflineBanner />

      <div className="flex flex-1">
        {/* Desktop Sidebar Navigation */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
          <div className="h-16 px-6 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
            <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              KothaCoach
            </span>
          </div>

          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => void toggleTheme()}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
          {/* Compact Mobile Header (stays strictly within 15% mobile sticky cap alongside bottom bar) */}
          <header className="lg:hidden sticky top-0 z-30 h-13 px-4 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              KothaCoach
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void toggleTheme()}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300"
                aria-label="Toggle light or dark mode"
              >
                {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
              </button>
              <PWAInstallButton compact />
            </div>
          </header>

          <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
            {loading && !summary ? (
              <div className="py-16 flex items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Loading your personal classroom...</span>
              </div>
            ) : summary ? (
              <>
                {section === 'home' && (
                  <HomeDashboard
                    summary={summary}
                    onNavigate={handleNavigate}
                    onRefresh={() => void loadDashboard()}
                  />
                )}
                {section === 'speaking' && (
                  <SpeakingCoach
                    settings={summary.settings}
                    onSessionUpdated={() => void loadDashboard()}
                  />
                )}
                {section === 'grammar' && (
                  <GrammarCenter onProgressUpdated={() => void loadDashboard()} />
                )}
                {section === 'vocabulary' && (
                  <VocabularyBuilder
                    settings={summary.settings}
                    onProgressUpdated={() => void loadDashboard()}
                  />
                )}
                {section === 'listening' && (
                  <ListeningPractice onProgressUpdated={() => void loadDashboard()} />
                )}
                {section === 'test' && (
                  <WeeklyTestCenter onTestCompleted={() => void loadDashboard()} />
                )}
                {section === 'progress' && <ProgressAnalytics summary={summary} />}
                {section === 'history' && (
                  <LearningHistory onDataChanged={() => void loadDashboard()} />
                )}
                {section === 'settings' && (
                  <SettingsView
                    settings={summary.settings}
                    emailLoginEnabled={authStatus.emailLoginEnabled}
                    onSettingsSaved={(updated) => {
                      syncTheme(updated.theme);
                      setSummary((prev) => (prev ? { ...prev, settings: updated } : prev));
                    }}
                    onLockApp={() => {
                      setAuthToken(null);
                      setAuthStatus((prev) => ({ ...prev, authenticated: false }));
                    }}
                  />
                )}
              </>
            ) : null}
          </main>
        </div>
      </div>

      {/* Mobile Fixed Bottom Tab Bar (5 ergonomic thumb-zone tabs) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center"
      >
        {(
          [
            { id: 'home', label: 'Home', icon: Home },
            { id: 'speaking', label: 'Speak', icon: Mic },
            { id: 'grammar', label: 'Grammar', icon: BookOpen },
            { id: 'test', label: 'Test', icon: Award },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleNavigate(tab.id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 ${
                active
                  ? 'text-teal-700 dark:text-teal-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[11px] leading-tight whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 ${
            ['vocabulary', 'listening', 'progress', 'history', 'settings'].includes(section)
              ? 'text-teal-700 dark:text-teal-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Menu className="w-5 h-5" />
          <span className="text-[11px] leading-tight whitespace-nowrap">More</span>
        </button>
      </nav>

      {/* Mobile Bottom Sheet Drawer for Remaining Sections */}
      {mobileMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-slate-950/60 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="All sections"
        >
          <div className="w-full rounded-t-3xl bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 p-5 pb-8 space-y-4">
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto" />
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                All Learning Sections
              </h2>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`min-h-[48px] px-4 rounded-xl border flex items-center gap-2.5 text-sm font-medium ${
                      active
                        ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
