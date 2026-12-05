import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, Plus, Square, Volume2 } from 'lucide-react';
import type { ListeningExercise } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { playAudioBase64, speakBrowserFallback, stopActiveAudio } from '../lib/audioUtils';

interface ListeningPracticeProps {
  onProgressUpdated: () => void;
}

export const ListeningPractice: React.FC<ListeningPracticeProps> = ({ onProgressUpdated }) => {
  const [exercises, setExercises] = useState<ListeningExercise[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [slowMode, setSlowMode] = useState(true);
  const [showTranscript, setShowTranscript] = useState(false);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{
    score: number;
    correct: number;
    total: number;
    results: Array<{
      id: string;
      isCorrect: boolean;
      bengaliExplanation: string;
    }>;
  } | null>(null);
  const [error, setError] = useState('');

  const loadExercises = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<ListeningExercise[]>('/api/listening', {
        cacheKey: 'listening_exercises',
      });
      setExercises(data);
      if (data.length > 0 && selectedId === null) {
        setSelectedId(data[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load listening exercises.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadExercises();
    return () => stopActiveAudio();
  }, []);

  const active = exercises.find((e) => e.id === selectedId) || exercises[0] || null;

  const playPassage = async () => {
    if (!active) return;
    if (playing) {
      stopActiveAudio();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    setError('');
    try {
      const res = await apiFetch<{ audioBase64: string | null }>('/api/speaking/tts', {
        method: 'POST',
        body: JSON.stringify({ text: active.transcript, speed: slowMode ? 'slow' : 'normal' }),
      });
      if (res.audioBase64) {
        await playAudioBase64(res.audioBase64, 'audio/wav', slowMode ? 0.92 : 1.0);
      } else {
        await speakBrowserFallback(active.transcript, slowMode ? 0.82 : 0.98);
      }
    } catch {
      await speakBrowserFallback(active.transcript, slowMode ? 0.82 : 0.98);
    } finally {
      setPlaying(false);
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    setError('');
    try {
      const res = await apiFetch<{ id: number }>('/api/listening/generate', {
        method: 'POST',
      });
      await loadExercises();
      setSelectedId(res.id);
      setAnswers({});
      setResult(null);
      setShowTranscript(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate listening exercise.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active) return;
    setSubmitting(true);
    try {
      const answerArr = active.questions.map((_, idx) => answers[idx] ?? -1);
      const res = await apiFetch<NonNullable<typeof result>>(`/api/listening/${active.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers: answerArr, durationSeconds: 150 }),
      });
      setResult(res);
      setShowTranscript(true);
      await loadExercises();
      onProgressUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit listening answers.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading listening exercises...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Listening Practice
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            অডিও শুনে বোঝার অভ্যাস করুন এবং প্রশ্নের উত্তর দিন।
          </p>
        </div>
        <button
          type="button"
          disabled={generating}
          onClick={() => void handleGenerate()}
          className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 self-start sm:self-auto"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          <span>{generating ? 'Creating Audio Lesson...' : 'New AI Listening Lesson'}</span>
        </button>
      </div>

      {error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}

      {/* Exercise Selector */}
      <div className="flex flex-wrap gap-2">
        {exercises.map((ex) => (
          <button
            key={ex.id}
            type="button"
            onClick={() => {
              stopActiveAudio();
              setPlaying(false);
              setSelectedId(ex.id);
              setAnswers({});
              setResult(null);
              setShowTranscript(false);
            }}
            className={`min-h-[44px] px-4 py-2 rounded-xl border text-sm font-medium inline-flex items-center gap-2 transition-colors ${
              active?.id === ex.id
                ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
            }`}
          >
            <span>{ex.title}</span>
            {ex.completed && <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
          </button>
        ))}
      </div>

      {active && (
        <article className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {active.mode === 'professional' ? 'Client & Business Audio' : 'Everyday Conversation Audio'}
              </p>
              <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
                {active.title}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSlowMode((s) => !s)}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Speed: {slowMode ? 'Slow (Beginner)' : 'Normal'}
              </button>
              <button
                type="button"
                onClick={() => void playPassage()}
                className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2"
              >
                {playing ? <Square className="w-4 h-4 fill-current" /> : <Volume2 className="w-4 h-4" />}
                <span>{playing ? 'Stop Audio' : 'Play Listening Audio'}</span>
              </button>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className="min-h-[40px] inline-flex items-center gap-2 text-sm font-medium text-teal-700 dark:text-teal-400 hover:underline"
            >
              {showTranscript ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              <span>{showTranscript ? 'Hide Transcript & Bengali Summary' : 'Show Transcript & Bengali Summary'}</span>
            </button>

            {showTranscript && (
              <div className="mt-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-sm">
                <p className="text-slate-900 dark:text-slate-100 leading-relaxed">{active.transcript}</p>
                <p className="pt-2 border-t border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  {active.bengaliSummary}
                </p>
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-5">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Comprehension Questions
            </h3>
            {active.questions.map((q, qIdx) => (
              <div key={q.id} className="space-y-2">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {qIdx + 1}. {q.question}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {q.options.map((opt, optIdx) => (
                    <button
                      key={optIdx}
                      type="button"
                      onClick={() => setAnswers((prev) => ({ ...prev, [qIdx]: optIdx }))}
                      className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-left text-sm transition-colors ${
                        answers[qIdx] === optIdx
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-medium'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            ))}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[48px] px-6 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium"
            >
              {submitting ? 'Checking...' : 'Check Listening Answers'}
            </button>
          </form>

          {result && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Listening Result
                </h4>
                <span className="font-mono font-bold tabular-nums text-teal-700 dark:text-teal-400">
                  {result.score}% ({result.correct}/{result.total})
                </span>
              </div>
              {result.results.map((r, i) => (
                <div key={r.id} className="text-sm">
                  <p className={r.isCorrect ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-amber-700 dark:text-amber-400 font-medium'}>
                    Question {i + 1}: {r.isCorrect ? 'Correct' : 'Incorrect'}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">{r.bengaliExplanation}</p>
                </div>
              ))}
            </div>
          )}
        </article>
      )}
    </div>
  );
};
