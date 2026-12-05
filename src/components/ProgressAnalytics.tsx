import React from 'react';
import type { DashboardSummary } from '../../shared/types';

interface ProgressAnalyticsProps {
  summary: DashboardSummary;
}

export const ProgressAnalytics: React.FC<ProgressAnalyticsProps> = ({ summary }) => {
  const { settings, latestWeeklyTest, dailyActivityHistory, weeklyScoreHistory } = summary;
  const maxDailyMin = Math.max(settings.dailyMinutes || 30, ...dailyActivityHistory.map((d) => d.minutes), 10);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          My Progress
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Actual practice records, test scores, and mistake trends stored in your database.
        </p>
      </div>

      {/* Primary KPI Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Current English Level</p>
          <p className="mt-1 text-xl font-bold capitalize text-slate-900 dark:text-slate-100">
            {settings.englishLevel}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {settings.learningMode === 'professional' ? 'Client & Retouching' : 'Beginner Everyday'}
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total Learning Time</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {summary.totalLearningMinutes} min
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Speaking: {summary.totalSpeakingMinutes} min
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Grammar Average</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {summary.grammarAvgScore !== null ? `${summary.grammarAvgScore}%` : 'No quizzes yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary.grammarCompleted}/{summary.grammarTotal} completed
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Pronunciation Score</p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {latestWeeklyTest ? `${latestWeeklyTest.pronunciationScore}/100` : 'No test yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Daily streak: {summary.streakDays} days
          </p>
        </div>
      </section>

      {/* Daily Practice Bar Chart */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Daily Practice Minutes (Last 14 Active Days)
        </h2>
        {dailyActivityHistory.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
            No practice sessions recorded yet. Start speaking or complete a grammar lesson to see your chart.
          </p>
        ) : (
          <div className="mt-5 flex items-end gap-2 sm:gap-3 h-44 pt-4">
            {dailyActivityHistory.map((d) => {
              const heightPct = Math.max(6, Math.round((d.minutes / maxDailyMin) * 100));
              return (
                <div key={d.dateKey} className="flex-1 flex flex-col items-center gap-1.5 min-w-0">
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {d.minutes}m
                  </span>
                  <div className="w-full max-w-[36px] h-28 bg-slate-100 dark:bg-slate-800 rounded-lg flex items-end overflow-hidden">
                    <div
                      className="w-full bg-teal-600 dark:bg-teal-500 rounded-t-md transition-all"
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate max-w-full">
                    {d.dateKey.slice(5)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Skill Breakdown & Common Mistakes */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Latest Weekly Skill Breakdown
          </h2>
          {!latestWeeklyTest ? (
            <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
              Complete a Weekly Test to generate your 6-skill breakdown.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {[
                ['Speaking', latestWeeklyTest.speakingScore],
                ['Grammar', latestWeeklyTest.grammarScore],
                ['Vocabulary', latestWeeklyTest.vocabularyScore],
                ['Listening', latestWeeklyTest.listeningScore],
                ['Sentence Formation', latestWeeklyTest.sentenceScore],
                ['Pronunciation (Audio)', latestWeeklyTest.pronunciationScore],
              ].map(([label, score]) => (
                <div key={String(label)}>
                  <div className="flex justify-between text-xs sm:text-sm mb-1">
                    <span className="text-slate-700 dark:text-slate-300">{label}</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {score}/100
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-teal-600 dark:bg-teal-500 rounded-full"
                      style={{ width: `${Number(score)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Common Mistake Patterns
            </h2>
            {summary.topMistakeCategories.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                No mistakes logged yet. Speak with Maya to track recurring patterns.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {summary.topMistakeCategories.map((m) => (
                  <div key={m.category} className="py-2.5 flex items-center justify-between text-sm">
                    <span className="capitalize text-slate-700 dark:text-slate-300">
                      {m.category.replace('_', ' ')}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {m.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {weeklyScoreHistory.length > 0 && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
                Weekly Score History
              </h3>
              <div className="space-y-1.5">
                {weeklyScoreHistory.map((w) => (
                  <div key={w.weekNumber} className="flex items-center justify-between text-sm">
                    <span className="text-slate-600 dark:text-slate-400">
                      Week {w.weekNumber} · {new Date(w.takenAt).toLocaleDateString()}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-teal-700 dark:text-teal-400">
                      {w.overallScore}/100
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
