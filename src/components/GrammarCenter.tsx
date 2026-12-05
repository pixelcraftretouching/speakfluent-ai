import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Loader2, Volume2 } from 'lucide-react';
import type { GrammarLesson } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { playAudioBase64, speakBrowserFallback } from '../lib/audioUtils';

interface GrammarCenterProps {
  onProgressUpdated: () => void;
}

export const GrammarCenter: React.FC<GrammarCenterProps> = ({ onProgressUpdated }) => {
  const [lessons, setLessons] = useState<GrammarLesson[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Lesson practice & quiz state
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [practiceAnswer, setPracticeAnswer] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<{
    score: number;
    correctCount: number;
    totalQuestions: number;
    quizResults: Array<{
      id: string;
      chosenIndex: number;
      correctIndex: number;
      isCorrect: boolean;
      bengaliExplanation: string;
    }>;
    aiPracticeFeedback: {
      isCorrect: boolean;
      correctedSentence: string;
      bengaliFeedback: string;
      encouragementEn: string;
    } | null;
  } | null>(null);

  const loadLessons = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<GrammarLesson[]>('/api/grammar', { cacheKey: 'grammar_lessons' });
      setLessons(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load grammar lessons.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLessons();
  }, []);

  const activeLesson = lessons.find((l) => l.id === selectedId) || null;

  const speakExample = async (text: string) => {
    try {
      const res = await apiFetch<{ audioBase64: string | null }>('/api/speaking/tts', {
        method: 'POST',
        body: JSON.stringify({ text, speed: 'slow' }),
      });
      if (res.audioBase64) {
        await playAudioBase64(res.audioBase64, 'audio/wav', 0.94);
      } else {
        await speakBrowserFallback(text, 0.85);
      }
    } catch {
      await speakBrowserFallback(text, 0.85);
    }
  };

  const handleSelectLesson = (lesson: GrammarLesson) => {
    setSelectedId(lesson.id);
    setQuizAnswers({});
    setPracticeAnswer('');
    setSubmitResult(null);
    setError('');
  };

  const handleSubmitLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLesson) return;
    setSubmitting(true);
    setError('');
    try {
      const answersArray = activeLesson.quiz.map((_, idx) => quizAnswers[idx] ?? -1);
      const res = await apiFetch<NonNullable<typeof submitResult>>(
        `/api/grammar/${activeLesson.id}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            answers: answersArray,
            practiceAnswer,
            durationSeconds: 180,
          }),
        }
      );
      setSubmitResult(res);
      await loadLessons();
      onProgressUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not evaluate lesson.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading grammar lessons...</span>
      </div>
    );
  }

  if (activeLesson) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            className="min-h-[44px] px-3 -ml-3 rounded-xl inline-flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>All Grammar Lessons</span>
          </button>
          {activeLesson.completed && (
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" />
              Completed · {activeLesson.score ?? 100}%
            </span>
          )}
        </div>

        <article className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-6">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activeLesson.level} · {activeLesson.mode === 'professional' ? 'Client & Work' : 'Everyday Basics'}
            </p>
            <h1 className="mt-1 text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              {activeLesson.title}
            </h1>
            <p className="mt-1 text-sm font-medium text-teal-700 dark:text-teal-400">
              {activeLesson.bengaliTitle}
            </p>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
              Simple Bengali Explanation
            </h2>
            <p className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed">
              {activeLesson.bengaliExplanation}
            </p>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              English Examples
            </h2>
            <div className="space-y-3">
              {activeLesson.examples.map((ex, i) => (
                <div
                  key={i}
                  className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm sm:text-base font-medium text-slate-900 dark:text-slate-100">
                      {ex.english}
                    </p>
                    <button
                      type="button"
                      onClick={() => void speakExample(ex.english)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 inline-flex items-center gap-1 shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Listen</span>
                    </button>
                  </div>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{ex.bengali}</p>
                  {ex.highlight && (
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{ex.highlight}</p>
                  )}
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleSubmitLesson} className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Practice Writing Exercise (AI Checked in Bengali)
              </h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {activeLesson.practicePrompt}
              </p>
              <textarea
                rows={3}
                value={practiceAnswer}
                onChange={(e) => setPracticeAnswer(e.target.value)}
                placeholder="Write your English sentence here (optional or recommended)..."
                className="mt-2.5 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Quick Grammar Quiz
              </h2>
              {activeLesson.quiz.map((q, qIdx) => (
                <div key={q.id} className="space-y-2">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {qIdx + 1}. {q.question}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((opt, optIdx) => {
                      const chosen = quizAnswers[qIdx] === optIdx;
                      return (
                        <button
                          key={optIdx}
                          type="button"
                          onClick={() => setQuizAnswers((prev) => ({ ...prev, [qIdx]: optIdx }))}
                          className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-left text-sm transition-colors ${
                            chosen
                              ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/50 text-teal-900 dark:text-teal-200 font-medium'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {error && (
              <p className="text-sm text-red-600 dark:text-red-400" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[48px] px-6 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{submitting ? 'Checking...' : 'Check Answers & Save Progress'}</span>
            </button>
          </form>

          {submitResult && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Lesson Result
                </h3>
                <span className="text-base font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
                  {submitResult.score}% ({submitResult.correctCount}/{submitResult.totalQuestions})
                </span>
              </div>

              <div className="space-y-2.5">
                {submitResult.quizResults.map((qr, i) => (
                  <div key={qr.id} className="text-sm">
                    <p
                      className={
                        qr.isCorrect
                          ? 'font-medium text-emerald-700 dark:text-emerald-400'
                          : 'font-medium text-amber-700 dark:text-amber-400'
                      }
                    >
                      Question {i + 1}: {qr.isCorrect ? 'Correct' : 'Needs Review'}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5">{qr.bengaliExplanation}</p>
                  </div>
                ))}
              </div>

              {submitResult.aiPracticeFeedback && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-sm">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    AI Teacher Feedback on Your Sentence:
                  </p>
                  <p className="text-emerald-700 dark:text-emerald-400 font-medium">
                    Natural version: {submitResult.aiPracticeFeedback.correctedSentence}
                  </p>
                  <p className="text-slate-700 dark:text-slate-300">
                    {submitResult.aiPracticeFeedback.bengaliFeedback}
                  </p>
                </div>
              )}
            </div>
          )}
        </article>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          Grammar Learning Center
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          সহজ বাংলা ব্যাখ্যা, বাস্তব উদাহরণ ও কুইজসহ ১০টি প্রয়োজনীয় ইংরেজি গ্রামার অধ্যায়।
        </p>
      </div>

      {error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {lessons.map((lesson, idx) => (
          <button
            key={lesson.id}
            type="button"
            onClick={() => handleSelectLesson(lesson)}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 text-left hover:border-teal-600/60 transition-colors flex flex-col justify-between gap-3"
          >
            <div>
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Lesson {String(idx + 1).padStart(2, '0')} · {lesson.mode === 'professional' ? 'Client & Work' : 'Beginner'}
                </span>
                {lesson.completed && (
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {lesson.score ?? 100}%
                  </span>
                )}
              </div>
              <h2 className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                {lesson.title}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                {lesson.bengaliTitle}
              </p>
            </div>
            <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
              {lesson.completed ? 'Review Lesson' : 'Start Lesson'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};
