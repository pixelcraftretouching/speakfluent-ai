import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Briefcase,
  CheckCircle2,
  Circle,
  Headphones,
  Mic,
  RefreshCw,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { DashboardSummary, LearningMode, NavSection } from '../../shared/types';
import { apiFetch } from '../lib/api';

interface HomeDashboardProps {
  summary: DashboardSummary;
  onNavigate: (section: NavSection) => void;
  onRefresh: () => void;
}

const STUDIO_HERO_URL = '/src/assets/images/retouching_studio_scene_1796405642632.jpg';
const TEACHER_PORTRAIT_URL = '/src/assets/images/teacher_avatar_portrait_1796405642768.jpg';

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  summary,
  onNavigate,
  onRefresh,
}) => {
  const [switchingMode, setSwitchingMode] = useState(false);
  const [heroImgError, setHeroImgError] = useState(false);
  const [avatarImgError, setAvatarImgError] = useState(false);

  const { settings } = summary;
  const dailyGoal = settings.dailyMinutes || 30;
  const progressPct = Math.min(100, Math.round((summary.todayTotalMinutes / dailyGoal) * 100));

  const switchMode = async (mode: LearningMode) => {
    if (mode === settings.learningMode || switchingMode) return;
    setSwitchingMode(true);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ learningMode: mode }),
      });
      onRefresh();
    } catch {
      // Handled gracefully
    } finally {
      setSwitchingMode(false);
    }
  };

  const mapBlockToNav = (id: string): NavSection => {
    switch (id) {
      case 'speaking':
        return 'speaking';
      case 'grammar':
        return 'grammar';
      case 'vocabulary':
        return 'vocabulary';
      case 'listening':
        return 'listening';
      case 'revision':
        return 'history';
      default:
        return 'speaking';
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-4">
              {!avatarImgError ? (
                <img
                  src={TEACHER_PORTRAIT_URL}
                  alt="Maya, your personal AI English teacher"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarImgError(true)}
                  className="w-14 h-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-2xl bg-teal-700 text-white flex items-center justify-center font-semibold text-lg shrink-0">
                  M
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  Maya · Personal English Coach
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {settings.englishLevel} level · {settings.dailyMinutes} min/day · Bengali support
                </p>
              </div>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 leading-tight">
              Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'},{' '}
              {settings.userName}. Ready to speak English?
            </h1>
            <p className="mt-2.5 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              প্রতিদিন মাত্র ৩০ মিনিট কথা বলে, ভুলের সহজ বাংলা ব্যাখ্যা দেখে এবং শব্দ শিখে আত্মবিশ্বাসের সাথে ইংরেজি বলুন।
            </p>
          </div>

          <div className="mt-6 space-y-4">
            {/* Learning Mode Switcher */}
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                Active Teaching Mode
              </p>
              <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => void switchMode('beginner')}
                  disabled={switchingMode}
                  className={`flex-1 sm:flex-initial min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    settings.learningMode === 'beginner'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Mode A: Beginner Everyday
                </button>
                <button
                  type="button"
                  onClick={() => void switchMode('professional')}
                  disabled={switchingMode}
                  className={`flex-1 sm:flex-initial min-h-[44px] px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1.5 ${
                    settings.learningMode === 'professional'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Briefcase className="w-4 h-4 shrink-0" />
                  <span>Mode B: Client & Retouching</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('speaking')}
                className="min-h-[48px] px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white font-medium text-sm sm:text-base inline-flex items-center gap-2.5 transition-colors whitespace-nowrap"
              >
                <Mic className="w-5 h-5 shrink-0" />
                <span>Start AI Speaking Practice</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('test')}
                className="min-h-[48px] px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium text-sm inline-flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <Award className="w-4 h-4 shrink-0" />
                <span>{summary.weeklyTestDue ? 'Take Weekly Test' : 'Weekly Tests'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Visual Context Card */}
        <div className="lg:col-span-5 rounded-2xl overflow-hidden bg-slate-900 border border-slate-200 dark:border-slate-800 relative min-h-[220px] flex flex-col justify-end">
          {!heroImgError ? (
            <img
              src={STUDIO_HERO_URL}
              alt="Image retouching and client communication workspace"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgError(true)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-teal-900 via-slate-900 to-slate-950" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-transparent" />
          <div className="relative p-6 text-white">
            <p className="text-xs font-medium text-teal-300">
              {settings.learningMode === 'professional'
                ? 'Professional Practice Focus'
                : 'Everyday Confidence Focus'}
            </p>
            <h2 className="mt-1 text-lg font-semibold leading-snug">
              {settings.learningMode === 'professional'
                ? 'Client Briefs, Pricing & Retouching Conversations'
                : 'Clear Daily Sentences, Tenses & Natural Pronunciation'}
            </h2>
            <p className="mt-1.5 text-xs text-slate-200 leading-relaxed">
              {settings.learningMode === 'professional'
                ? 'Practice discussing RAW files, natural skin texture, revisions, and delivery deadlines.'
                : 'Start slow with friendly questions and build speaking confidence step by step.'}
            </p>
          </div>
        </div>
      </section>

      {/* 4-Column Key Metric Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Today’s Goal</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {summary.todayTotalMinutes} <span className="text-sm font-normal text-slate-500">/ {dailyGoal} min</span>
          </p>
          <div className="mt-2.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-teal-600 rounded-full transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Learning Streak</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {summary.streakDays} <span className="text-sm font-normal text-slate-500">days</span>
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Total {summary.totalLearningMinutes} min practiced
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Vocabulary Learned</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {summary.vocabLearned} <span className="text-sm font-normal text-slate-500">/ {summary.vocabTotal}</span>
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {summary.vocabDifficult} marked difficult
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Latest Weekly Test</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {summary.latestWeeklyTest ? `${summary.latestWeeklyTest.overallScore}/100` : 'Not taken'}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {summary.unmasteredCorrectionsCount} mistakes to revise
          </p>
        </div>
      </section>

      {/* Weekly Test Due Banner */}
      {summary.weeklyTestDue && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
              Weekly Assessment Ready
            </p>
            <h3 className="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-100">
              {summary.latestWeeklyTest
                ? `It has been ${summary.daysSinceLastTest} days since your last weekly test.`
                : 'Take your first baseline assessment to measure Speaking, Grammar, Vocabulary, and Listening.'}
            </h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              আপনার অগ্রগতি মাপতে এবং পরের সপ্তাহের পরিকল্পনা তৈরি করতে সাপ্তাহিক পরীক্ষা দিন।
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('test')}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <span>Start Weekly Test</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </section>
      )}

      {/* Daily 30-Minute Learning Routine */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Today’s {dailyGoal}-Minute Learning Routine
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Tap any block to begin · Progress saves automatically even if you miss a day
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="text-sm font-medium text-teal-700 dark:text-teal-400 hover:underline self-start sm:self-auto min-h-[44px] inline-flex items-center"
          >
            Customize Duration
          </button>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {settings.schedule.map((block) => {
            const doneMins = summary.todayMinutesByActivity[block.id] || 0;
            const isComplete = doneMins >= block.minutes;
            const targetNav = mapBlockToNav(block.id);

            const Icon =
              block.id === 'speaking'
                ? Mic
                : block.id === 'grammar'
                  ? BookOpen
                  : block.id === 'vocabulary'
                    ? Sparkles
                    : block.id === 'listening'
                      ? Headphones
                      : RefreshCw;

            return (
              <button
                key={block.id}
                type="button"
                onClick={() => onNavigate(targetNav)}
                className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-xl transition-colors"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isComplete
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm sm:text-base font-medium text-slate-900 dark:text-slate-100 truncate">
                      {block.label}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {block.bengaliLabel} · {doneMins}/{block.minutes} min today
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {block.minutes}m
                  </span>
                  {isComplete ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Circle className="w-5 h-5 text-slate-300 dark:text-slate-600" />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Quick Jump Grid for Core Modules */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('grammar')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 text-left hover:border-teal-500/60 transition-colors"
        >
          <BookOpen className="w-5 h-5 text-teal-700 dark:text-teal-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            Grammar Center
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.grammarCompleted}/{summary.grammarTotal} lessons completed
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('vocabulary')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 text-left hover:border-teal-500/60 transition-colors"
        >
          <Volume2 className="w-5 h-5 text-teal-700 dark:text-teal-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            Vocabulary Builder
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.vocabSaved} saved · Bengali meanings & pronunciation
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('listening')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 text-left hover:border-teal-500/60 transition-colors"
        >
          <Headphones className="w-5 h-5 text-teal-700 dark:text-teal-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            Listening Practice
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.listeningCompleted}/{summary.listeningTotal} audio passages finished
          </p>
        </button>
      </section>
    </div>
  );
};
