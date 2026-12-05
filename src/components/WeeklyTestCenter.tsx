import React, { useEffect, useRef, useState } from 'react';
import { Award, CheckCircle2, Loader2, Mic, Square, Volume2 } from 'lucide-react';
import type { ProgressReport, WeeklyTestResult } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { blobToBase64, playAudioBase64, speakBrowserFallback } from '../lib/audioUtils';

interface WeeklyTestCenterProps {
  onTestCompleted: () => void;
}

interface PreparedTest {
  weekNumber: number;
  grammarQuestions: Array<{ id: string; topic: string; question: string; options: string[] }>;
  vocabQuestions: Array<{ id: string; word: string; exampleSentence: string; options: string[] }>;
  listeningExercise: {
    id: number;
    title: string;
    transcript: string;
    questions: Array<{ id: string; question: string; options: string[] }>;
  } | null;
  speakingPrompt: string;
  sentencePrompt: string;
}

export const WeeklyTestCenter: React.FC<WeeklyTestCenterProps> = ({ onTestCompleted }) => {
  const [prepared, setPrepared] = useState<PreparedTest | null>(null);
  const [pastTests, setPastTests] = useState<WeeklyTestResult[]>([]);
  const [pastReports, setPastReports] = useState<ProgressReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [testActive, setTestActive] = useState(false);

  // Answers state
  const [grammarAnswers, setGrammarAnswers] = useState<Record<string, number>>({});
  const [vocabAnswers, setVocabAnswers] = useState<Record<string, string>>({});
  const [listeningAnswers, setListeningAnswers] = useState<Record<string, number>>({});
  const [sentenceAnswer, setSentenceAnswer] = useState('');
  const [speakingTranscript, setSpeakingTranscript] = useState('');
  const [speakingAudioBase64, setSpeakingAudioBase64] = useState<string | undefined>(undefined);
  const [speakingAudioMimeType, setSpeakingAudioMimeType] = useState<string | undefined>(undefined);
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [latestResult, setLatestResult] = useState<{
    test: WeeklyTestResult;
    improvementDelta: number | null;
  } | null>(null);
  const [error, setError] = useState('');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [prep, hist] = await Promise.all([
        apiFetch<PreparedTest>('/api/tests/prepare'),
        apiFetch<{ tests: WeeklyTestResult[]; reports: ProgressReport[] }>('/api/tests/history', {
          cacheKey: 'weekly_tests_history',
        }),
      ]);
      setPrepared(prep);
      setPastTests(hist.tests);
      setPastReports(hist.reports);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load weekly test.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const playListeningAudio = async () => {
    if (!prepared?.listeningExercise) return;
    try {
      const res = await apiFetch<{ audioBase64: string | null }>('/api/speaking/tts', {
        method: 'POST',
        body: JSON.stringify({ text: prepared.listeningExercise.transcript, speed: 'slow' }),
      });
      if (res.audioBase64) {
        await playAudioBase64(res.audioBase64, 'audio/wav', 0.94);
      } else {
        await speakBrowserFallback(prepared.listeningExercise.transcript, 0.85);
      }
    } catch {
      await speakBrowserFallback(prepared.listeningExercise.transcript, 0.85);
    }
  };

  const toggleRecording = async () => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) =>
        MediaRecorder.isTypeSupported(m)
      );
      const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const b64 = await blobToBase64(blob);
        setSpeakingAudioBase64(b64);
        setSpeakingAudioMimeType(blob.type || 'audio/webm');
      };
      recorderRef.current = recorder;
      const start = Date.now();
      setRecordSec(0);
      timerRef.current = window.setInterval(() => {
        setRecordSec(Math.floor((Date.now() - start) / 1000));
      }, 250);
      recorder.start();
      setRecording(true);
    } catch {
      setError('Microphone permission denied. You can enable mic permission to test speaking & pronunciation.');
    }
  };

  const handleSubmitTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prepared) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await apiFetch<{ test: WeeklyTestResult; improvementDelta: number | null }>(
        '/api/tests/submit',
        {
          method: 'POST',
          body: JSON.stringify({
            weekNumber: prepared.weekNumber,
            grammarAnswers,
            vocabAnswers,
            listeningExerciseId: prepared.listeningExercise?.id || null,
            listeningAnswers,
            speakingPrompt: prepared.speakingPrompt,
            speakingTranscript,
            speakingAudioBase64,
            speakingAudioMimeType,
            sentencePrompt: prepared.sentencePrompt,
            sentenceAnswer,
          }),
        }
      );
      setLatestResult(res);
      setTestActive(false);
      await loadData();
      onTestCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test evaluation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Preparing Weekly Assessment...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Weekly English Assessment
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            প্রতি ৭ দিনে Speaking, Grammar, Vocabulary, Listening, Sentence Formation এবং Pronunciation পরীক্ষা।
          </p>
        </div>

        {!testActive && prepared && (
          <button
            type="button"
            onClick={() => {
              setLatestResult(null);
              setGrammarAnswers({});
              setVocabAnswers({});
              setListeningAnswers({});
              setSentenceAnswer('');
              setSpeakingTranscript('');
              setSpeakingAudioBase64(undefined);
              setTestActive(true);
            }}
            className="min-h-[48px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 self-start sm:self-auto"
          >
            <Award className="w-4 h-4" />
            <span>Start Week {prepared.weekNumber} Test</span>
          </button>
        )}
      </div>

      {error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}

      {/* Latest Report Display */}
      {latestResult && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-teal-500/60 p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                Week {latestResult.test.weekNumber} Report Generated
              </p>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                Overall Score: {latestResult.test.overallScore}/100
              </h2>
            </div>
            {latestResult.improvementDelta !== null && (
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 font-mono tabular-nums">
                {latestResult.improvementDelta >= 0 ? '+' : ''}
                {latestResult.improvementDelta} pts vs previous week
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              ['Speaking', latestResult.test.speakingScore],
              ['Grammar', latestResult.test.grammarScore],
              ['Vocabulary', latestResult.test.vocabularyScore],
              ['Listening', latestResult.test.listeningScore],
              ['Sentence', latestResult.test.sentenceScore],
              ['Pronunciation', latestResult.test.pronunciationScore],
            ].map(([label, val]) => (
              <div
                key={String(label)}
                className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3"
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
                <p className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {val}/100
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div className="space-y-2">
              <h3 className="font-semibold text-emerald-700 dark:text-emerald-400">Strong Areas</h3>
              <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                {latestResult.test.evaluation.strengths.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-amber-700 dark:text-amber-400">Areas to Improve</h3>
              <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                {latestResult.test.evaluation.weakAreas.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2 text-sm">
            <h3 className="font-semibold text-slate-900 dark:text-slate-100">
              Bengali Recommendations & Next Week Plan
            </h3>
            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
              {latestResult.test.evaluation.recommendationsBn}
            </p>
            <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
              {latestResult.test.evaluation.nextWeekPlan.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Active Test Form */}
      {testActive && prepared && (
        <form onSubmit={handleSubmitTest} className="space-y-6">
          {/* 1. Speaking & Pronunciation */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              1. Speaking & Pronunciation Assessment
            </h2>
            <p className="text-sm text-slate-700 dark:text-slate-300">{prepared.speakingPrompt}</p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void toggleRecording()}
                className={`min-h-[48px] px-5 rounded-xl font-medium text-sm inline-flex items-center gap-2 ${
                  recording
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-teal-700 hover:bg-teal-800 text-white'
                }`}
              >
                {recording ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-4 h-4" />}
                <span>
                  {recording
                    ? `Stop Recording (${recordSec}s)`
                    : speakingAudioBase64
                      ? 'Re-record Voice Answer'
                      : 'Record Voice Answer'}
                </span>
              </button>
              {speakingAudioBase64 && !recording && (
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" />
                  Voice recording attached
                </span>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Optional backup transcript (if unable to use mic):
              </label>
              <textarea
                rows={2}
                value={speakingTranscript}
                onChange={(e) => setSpeakingTranscript(e.target.value)}
                placeholder="Type what you spoke if needed..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm"
              />
            </div>
          </section>

          {/* 2. Grammar */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              2. Grammar Test
            </h2>
            {prepared.grammarQuestions.map((q, idx) => (
              <div key={q.id} className="space-y-2">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {idx + 1}. {q.question}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {q.options.map((opt, optIdx) => (
                    <button
                      key={optIdx}
                      type="button"
                      onClick={() => setGrammarAnswers((p) => ({ ...p, [q.id]: optIdx }))}
                      className={`min-h-[44px] px-4 py-2 rounded-xl border text-left text-sm ${
                        grammarAnswers[q.id] === optIdx
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-medium'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>

          {/* 3. Vocabulary */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              3. Vocabulary Test
            </h2>
            {prepared.vocabQuestions.map((q, idx) => (
              <div key={q.id} className="space-y-2">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {idx + 1}. Meaning of “{q.word}”
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {q.options.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setVocabAnswers((p) => ({ ...p, [q.id]: opt }))}
                      className={`min-h-[44px] px-4 py-2 rounded-xl border text-left text-sm ${
                        vocabAnswers[q.id] === opt
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-medium'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>

          {/* 4. Listening */}
          {prepared.listeningExercise && (
            <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  4. Listening Test · {prepared.listeningExercise.title}
                </h2>
                <button
                  type="button"
                  onClick={() => void playListeningAudio()}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 text-sm font-medium inline-flex items-center gap-2"
                >
                  <Volume2 className="w-4 h-4" />
                  <span>Play Test Audio</span>
                </button>
              </div>
              {prepared.listeningExercise.questions.map((q, idx) => (
                <div key={q.id} className="space-y-2">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {idx + 1}. {q.question}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((opt, optIdx) => (
                      <button
                        key={optIdx}
                        type="button"
                        onClick={() => setListeningAnswers((p) => ({ ...p, [q.id]: optIdx }))}
                        className={`min-h-[44px] px-4 py-2 rounded-xl border text-left text-sm ${
                          listeningAnswers[q.id] === optIdx
                            ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-medium'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* 5. Sentence Formation */}
          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              5. Sentence Formation Test
            </h2>
            <p className="text-sm text-slate-700 dark:text-slate-300">{prepared.sentencePrompt}</p>
            <textarea
              rows={3}
              value={sentenceAnswer}
              onChange={(e) => setSentenceAnswer(e.target.value)}
              placeholder="Write your English response here..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 text-sm"
            />
          </section>

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[48px] px-6 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{submitting ? 'Evaluating Weekly Test...' : 'Submit & Generate Weekly Report'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTestActive(false)}
              className="min-h-[48px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-600 dark:text-slate-300"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Past Reports */}
      {!testActive && pastReports.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Previous Weekly Reports
          </h2>
          {pastReports.map((rep) => {
            const matchingTest = pastTests.find((t) => t.id === rep.weeklyTestId);
            return (
              <article
                key={rep.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Week {rep.weekNumber} Assessment ·{' '}
                    <span className="font-mono tabular-nums text-teal-700 dark:text-teal-400">
                      {rep.overallScore}/100
                    </span>
                  </p>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {new Date(rep.createdAt).toLocaleDateString()}
                    {rep.improvementDelta !== null &&
                      ` · ${rep.improvementDelta >= 0 ? '+' : ''}${rep.improvementDelta} vs last week`}
                  </span>
                </div>
                {matchingTest && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Speaking {matchingTest.speakingScore} · Grammar {matchingTest.grammarScore} · Vocab{' '}
                    {matchingTest.vocabularyScore} · Listening {matchingTest.listeningScore} · Sentence{' '}
                    {matchingTest.sentenceScore} · Pronunciation {matchingTest.pronunciationScore}
                  </p>
                )}
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {rep.recommendationsBn}
                </p>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
};
