import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Volume2,
} from 'lucide-react';
import type { UserSettings, VocabularyWord } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { playAudioBase64, speakBrowserFallback } from '../lib/audioUtils';

interface VocabularyBuilderProps {
  settings: UserSettings;
  onProgressUpdated: () => void;
}

export const VocabularyBuilder: React.FC<VocabularyBuilderProps> = ({
  settings,
  onProgressUpdated,
}) => {
  const [words, setWords] = useState<VocabularyWord[]>([]);
  const [filter, setFilter] = useState<'all' | 'saved' | 'learned' | 'difficult' | 'retouching'>('all');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');

  // Quick Revision Quiz state
  const [quizMode, setQuizMode] = useState(false);
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizScore, setQuizScore] = useState(0);
  const [quizDone, setQuizDone] = useState(false);
  const [selectedMeaning, setSelectedMeaning] = useState<string | null>(null);

  const loadWords = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<VocabularyWord[]>('/api/vocabulary', { cacheKey: 'vocabulary_list' });
      setWords(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load vocabulary.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWords();
  }, []);

  const speakWord = async (text: string) => {
    try {
      const res = await apiFetch<{ audioBase64: string | null }>('/api/speaking/tts', {
        method: 'POST',
        body: JSON.stringify({ text, speed: 'slow' }),
      });
      if (res.audioBase64) {
        await playAudioBase64(res.audioBase64, 'audio/wav', 0.92);
      } else {
        await speakBrowserFallback(text, 0.85);
      }
    } catch {
      await speakBrowserFallback(text, 0.85);
    }
  };

  const toggleFlag = async (
    word: VocabularyWord,
    field: 'saved' | 'learned' | 'difficult'
  ) => {
    const nextVal = !word[field];
    setWords((prev) =>
      prev.map((w) => (w.id === word.id ? { ...w, [field]: nextVal } : w))
    );
    try {
      await apiFetch(`/api/vocabulary/${word.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          [field]: nextVal,
          reviewed: field === 'learned' && nextVal,
        }),
      });
      onProgressUpdated();
    } catch {
      await loadWords();
    }
  };

  const handleGenerateWords = async () => {
    setGenerating(true);
    setError('');
    try {
      await apiFetch('/api/vocabulary/generate', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadWords();
      onProgressUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate new words.');
    } finally {
      setGenerating(false);
    }
  };

  const filteredWords = words.filter((w) => {
    if (filter === 'saved') return w.saved;
    if (filter === 'learned') return w.learned;
    if (filter === 'difficult') return w.difficult;
    if (filter === 'retouching') return w.category === 'retouching' || w.category === 'client_communication';
    return true;
  });

  const learnedCount = words.filter((w) => w.learned).length;
  const quizPool = words.slice(0, Math.min(5, words.length));

  const startQuiz = () => {
    setQuizMode(true);
    setQuizIndex(0);
    setQuizScore(0);
    setQuizDone(false);
    setSelectedMeaning(null);
  };

  const handleQuizAnswer = async (chosen: string) => {
    if (selectedMeaning !== null) return;
    const currentWord = quizPool[quizIndex];
    setSelectedMeaning(chosen);
    const isCorrect = chosen === currentWord.bengaliMeaning;
    const nextScore = quizScore + (isCorrect ? 1 : 0);
    if (isCorrect) setQuizScore(nextScore);

    setTimeout(async () => {
      if (quizIndex + 1 >= quizPool.length) {
        setQuizDone(true);
        const pct = Math.round((nextScore / quizPool.length) * 100);
        try {
          await apiFetch('/api/vocabulary/review-session', {
            method: 'POST',
            body: JSON.stringify({ score: pct, itemsCompleted: quizPool.length, durationSeconds: 120 }),
          });
          onProgressUpdated();
        } catch {
          // ignore offline
        }
      } else {
        setQuizIndex((i) => i + 1);
        setSelectedMeaning(null);
      }
    }, 900);
  };

  if (loading) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading vocabulary...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Vocabulary Builder
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {learnedCount} words learned · Daily goal: {settings.dailyVocabGoal} words
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {words.length >= 4 && (
            <button
              type="button"
              onClick={() => (quizMode ? setQuizMode(false) : startQuiz())}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-sm font-medium inline-flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{quizMode ? 'Back to Words' : 'Revision Quiz'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateWords()}
            className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            <span>{generating ? 'Generating...' : 'Add 5 AI Words'}</span>
          </button>
        </div>
      </div>

      {error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}

      {quizMode && quizPool.length > 0 ? (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 max-w-xl">
          {quizDone ? (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                Revision Complete
              </h2>
              <p className="text-base text-slate-700 dark:text-slate-300">
                Score:{' '}
                <span className="font-mono font-bold tabular-nums text-teal-700 dark:text-teal-400">
                  {quizScore}/{quizPool.length} ({Math.round((quizScore / quizPool.length) * 100)}%)
                </span>
              </p>
              <button
                type="button"
                onClick={startQuiz}
                className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium"
              >
                Practice Again
              </button>
            </div>
          ) : (
            (() => {
              const current = quizPool[quizIndex];
              const distractors = words
                .filter((w) => w.id !== current.id)
                .slice(0, 3)
                .map((w) => w.bengaliMeaning);
              const rawOpts = [current.bengaliMeaning, ...distractors];
              const shift = quizIndex % rawOpts.length;
              const options = [...rawOpts.slice(shift), ...rawOpts.slice(0, shift)];

              return (
                <div className="space-y-4">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Question {quizIndex + 1} of {quizPool.length}
                  </p>
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                      {current.word}
                    </h2>
                    <button
                      type="button"
                      onClick={() => void speakWord(current.word)}
                      className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-teal-700 dark:text-teal-400 inline-flex items-center gap-1"
                    >
                      <Volume2 className="w-4 h-4" />
                      <span>Pronounce</span>
                    </button>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Choose the correct Bengali meaning:
                  </p>
                  <div className="space-y-2.5">
                    {options.map((opt) => {
                      const isChosen = selectedMeaning === opt;
                      const isRight = opt === current.bengaliMeaning;
                      let btnStyle =
                        'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200';
                      if (selectedMeaning !== null) {
                        if (isRight) {
                          btnStyle =
                            'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-medium';
                        } else if (isChosen) {
                          btnStyle =
                            'border-red-500 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200';
                        }
                      }
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => void handleQuizAnswer(opt)}
                          className={`w-full min-h-[48px] px-4 py-3 rounded-xl border text-left text-sm transition-colors ${btnStyle}`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()
          )}
        </section>
      ) : (
        <>
          {/* Filter Bar */}
          <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 w-fit">
            {(
              [
                ['all', 'All Words'],
                ['saved', 'Saved'],
                ['learned', 'Learned'],
                ['difficult', 'Difficult'],
                ['retouching', 'Retouching & Client'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                  filter === key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredWords.map((w) => (
              <article
                key={w.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {w.category.replace('_', ' ')} · {w.pronunciation}
                    </p>
                    <h2 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-slate-100">
                      {w.word}
                    </h2>
                    <p className="mt-0.5 text-sm font-semibold text-teal-700 dark:text-teal-400">
                      {w.bengaliMeaning}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void speakWord(`${w.word}. ${w.exampleSentence}`)}
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0"
                    aria-label={`Listen to ${w.word}`}
                  >
                    <Volume2 className="w-5 h-5" />
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-sm">
                  <p className="text-slate-900 dark:text-slate-100 font-medium">
                    “{w.exampleSentence}”
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {w.bengaliExplanation}
                  </p>
                  {w.relatedWords.length > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Related: {w.relatedWords.join(' · ')}
                    </p>
                  )}
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void toggleFlag(w, 'learned')}
                    className={`min-h-[40px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                      w.learned
                        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{w.learned ? 'Learned' : 'Mark Learned'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleFlag(w, 'difficult')}
                    className={`min-h-[40px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                      w.difficult
                        ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>{w.difficult ? 'Difficult' : 'Flag Difficult'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleFlag(w, 'saved')}
                    className={`min-h-[40px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                      w.saved
                        ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    <span>{w.saved ? 'Saved' : 'Save'}</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
