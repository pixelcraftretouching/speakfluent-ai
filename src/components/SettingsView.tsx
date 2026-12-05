import React, { useState } from 'react';
import { Download, Lock, Moon, Sun, Upload } from 'lucide-react';
import type {
  DailyScheduleBlock,
  EnglishLevel,
  LearningMode,
  SpeechSpeed,
  ThemeMode,
  UserSettings,
  VoiceName,
} from '../../shared/types';
import { apiFetch } from '../lib/api';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  settings: UserSettings;
  emailLoginEnabled: boolean;
  onSettingsSaved: (updated: UserSettings) => void;
  onLockApp: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  emailLoginEnabled,
  onSettingsSaved,
  onLockApp,
}) => {
  const [userName, setUserName] = useState(settings.userName);
  const [englishLevel, setEnglishLevel] = useState<EnglishLevel>(settings.englishLevel);
  const [learningMode, setLearningMode] = useState<LearningMode>(settings.learningMode);
  const [dailyMinutes, setDailyMinutes] = useState(settings.dailyMinutes);
  const [schedule, setSchedule] = useState<DailyScheduleBlock[]>(settings.schedule);
  const [theme, setTheme] = useState<ThemeMode>(settings.theme);
  const [voiceName, setVoiceName] = useState<VoiceName>(settings.voiceName);
  const [speechSpeed, setSpeechSpeed] = useState<SpeechSpeed>(settings.speechSpeed);
  const [domainFocus, setDomainFocus] = useState(settings.domainFocus);
  const [dailyVocabGoal, setDailyVocabGoal] = useState(settings.dailyVocabGoal);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  // Passcode update state
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [passMsg, setPassMsg] = useState('');

  const updateScheduleMinutes = (id: DailyScheduleBlock['id'], mins: number) => {
    const next = schedule.map((b) => (b.id === id ? { ...b, minutes: Math.max(1, mins) } : b));
    setSchedule(next);
    setDailyMinutes(next.reduce((acc, b) => acc + b.minutes, 0));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg('');
    setError('');
    try {
      const updated = await apiFetch<UserSettings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          userName,
          englishLevel,
          learningMode,
          dailyMinutes,
          schedule,
          theme,
          voiceName,
          speechSpeed,
          domainFocus,
          dailyVocabGoal,
        }),
      });
      onSettingsSaved(updated);
      setStatusMsg('Settings saved successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    try {
      const data = await apiFetch<unknown>('/api/backup/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kothacoach-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setStatusMsg('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiFetch('/api/backup/restore', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      const fresh = await apiFetch<UserSettings>('/api/settings');
      onSettingsSaved(fresh);
      setStatusMsg('Backup restored safely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid backup file.');
    }
  };

  const handleChangePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMsg('');
    setError('');
    try {
      await apiFetch('/api/auth/change-passcode', {
        method: 'POST',
        body: JSON.stringify({ currentPasscode, newPasscode }),
      });
      setCurrentPasscode('');
      setNewPasscode('');
      setPassMsg('Passcode updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change passcode.');
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Settings</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Personalize your level, daily 30-minute plan, teacher voice, theme, and backups.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PWAInstallButton />
          <button
            type="button"
            onClick={onLockApp}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-2"
          >
            <Lock className="w-4 h-4" />
            <span>Lock</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400" role="status">
          {statusMsg}
        </p>
      )}
      {error && (
        <p className="text-sm font-medium text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}

      <form
        onSubmit={handleSave}
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Your Name
            </label>
            <input
              type="text"
              value={userName}
              onChange={(e) => setUserName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              English Level
            </label>
            <select
              value={englishLevel}
              onChange={(e) => setEnglishLevel(e.target.value as EnglishLevel)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            >
              <option value="beginner">Beginner</option>
              <option value="elementary">Elementary</option>
              <option value="intermediate">Intermediate</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Learning Mode
            </label>
            <select
              value={learningMode}
              onChange={(e) => setLearningMode(e.target.value as LearningMode)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            >
              <option value="beginner">Mode A: Beginner Everyday</option>
              <option value="professional">Mode B: Professional (Client & Retouching)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Appearance Theme
            </label>
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 w-full">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`flex-1 min-h-[38px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                  theme === 'light'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Light</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`flex-1 min-h-[38px] rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                  theme === 'dark'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Dark</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              AI Teacher Voice
            </label>
            <select
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value as VoiceName)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            >
              <option value="Kore">Kore (Warm & Clear)</option>
              <option value="Zephyr">Zephyr (Gentle & Bright)</option>
              <option value="Puck">Puck (Conversational)</option>
              <option value="Charon">Charon (Calm)</option>
              <option value="Fenrir">Fenrir (Deep)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Teacher Speaking Speed
            </label>
            <select
              value={speechSpeed}
              onChange={(e) => setSpeechSpeed(e.target.value as SpeechSpeed)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            >
              <option value="slow">Slow & Clear (Recommended for Beginners)</option>
              <option value="normal">Normal Conversational Pace</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
            Work & Business Focus (Used in Professional Mode)
          </label>
          <input
            type="text"
            value={domainFocus}
            onChange={(e) => setDomainFocus(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
          />
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Daily Learning Schedule
            </h2>
            <span className="text-sm font-mono tabular-nums font-semibold text-teal-700 dark:text-teal-400">
              Total: {dailyMinutes} min/day
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {schedule.map((block) => (
              <div
                key={block.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5"
              >
                <span className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                  {block.label}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={block.minutes}
                    onChange={(e) => updateScheduleMinutes(block.id, Number(e.target.value))}
                    className="w-16 min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-center font-mono tabular-nums"
                  />
                  <span className="text-xs text-slate-500">m</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 pt-2">
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-600 dark:text-slate-400">Daily Vocab Goal:</label>
            <input
              type="number"
              min={1}
              max={30}
              value={dailyVocabGoal}
              onChange={(e) => setDailyVocabGoal(Number(e.target.value))}
              className="w-16 min-h-[38px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-center font-mono tabular-nums"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-6 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      {/* Backup & Restore */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Backup & Restore Learning Data
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Export all your lessons, vocabulary, transcripts, corrections, and weekly tests to a JSON file, or restore from a previous backup.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleExport()}
            className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>Download Full Backup</span>
          </button>

          <label className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-sm font-medium inline-flex items-center gap-2 cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>Restore from Backup</span>
            <input type="file" accept="application/json" onChange={handleRestoreFile} className="sr-only" />
          </label>
        </div>
      </section>

      {!emailLoginEnabled && (
        <form
          onSubmit={handleChangePasscode}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Change Personal Passcode
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="password"
              value={currentPasscode}
              onChange={(e) => setCurrentPasscode(e.target.value)}
              placeholder="Current passcode"
              required
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <input
              type="password"
              value={newPasscode}
              onChange={(e) => setNewPasscode(e.target.value)}
              placeholder="New passcode (4+ chars)"
              required
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
          </div>
          {passMsg && <p className="text-sm text-emerald-700 dark:text-emerald-400">{passMsg}</p>}
          <button
            type="submit"
            className="min-h-[44px] px-5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium"
          >
            Update Passcode
          </button>
        </form>
      )}
    </div>
  );
};
