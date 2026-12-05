import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, Loader2, Play, Square, Trash2 } from 'lucide-react';
import type {
  ConversationSession,
  CorrectionItem,
  VoiceRecordingItem,
} from '../../shared/types';
import { apiFetch } from '../lib/api';
import { playAudioBase64, stopActiveAudio } from '../lib/audioUtils';

interface LearningHistoryProps {
  onDataChanged: () => void;
}

export const LearningHistory: React.FC<LearningHistoryProps> = ({ onDataChanged }) => {
  const [tab, setTab] = useState<'conversations' | 'recordings' | 'corrections'>('conversations');
  const [conversations, setConversations] = useState<ConversationSession[]>([]);
  const [selectedConv, setSelectedConv] = useState<ConversationSession | null>(null);
  const [recordings, setRecordings] = useState<VoiceRecordingItem[]>([]);
  const [corrections, setCorrections] = useState<CorrectionItem[]>([]);
  const [playingRecId, setPlayingRecId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [convs, recs, corrs] = await Promise.all([
        apiFetch<ConversationSession[]>('/api/conversations', { cacheKey: 'hist_conversations' }),
        apiFetch<VoiceRecordingItem[]>('/api/recordings', { cacheKey: 'hist_recordings' }),
        apiFetch<CorrectionItem[]>('/api/corrections', { cacheKey: 'hist_corrections' }),
      ]);
      setConversations(convs);
      setRecordings(recs);
      setCorrections(corrs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load learning history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
    return () => stopActiveAudio();
  }, []);

  const openConversation = async (id: number) => {
    try {
      const full = await apiFetch<ConversationSession>(`/api/conversations/${id}`, {
        cacheKey: `conv_${id}`,
      });
      setSelectedConv(full);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open conversation.');
    }
  };

  const deleteConversation = async (id: number) => {
    await apiFetch(`/api/conversations/${id}`, { method: 'DELETE' });
    if (selectedConv?.id === id) setSelectedConv(null);
    await loadAll();
    onDataChanged();
  };

  const toggleRecordingPlayback = async (rec: VoiceRecordingItem) => {
    if (playingRecId === rec.id) {
      stopActiveAudio();
      setPlayingRecId(null);
      return;
    }
    setPlayingRecId(rec.id);
    try {
      const data = await apiFetch<{ audioBase64: string; mimeType: string }>(
        `/api/recordings/${rec.id}/audio`
      );
      await playAudioBase64(data.audioBase64, data.mimeType || 'audio/webm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to play recording.');
    } finally {
      setPlayingRecId(null);
    }
  };

  const deleteRecording = async (id: number) => {
    if (playingRecId === id) {
      stopActiveAudio();
      setPlayingRecId(null);
    }
    await apiFetch(`/api/recordings/${id}`, { method: 'DELETE' });
    setRecordings((prev) => prev.filter((r) => r.id !== id));
    onDataChanged();
  };

  const toggleCorrectionMastered = async (c: CorrectionItem) => {
    const next = !c.mastered;
    setCorrections((prev) => prev.map((x) => (x.id === c.id ? { ...x, mastered: next } : x)));
    await apiFetch(`/api/corrections/${c.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ mastered: next }),
    });
    onDataChanged();
  };

  const exportLearningData = async () => {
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

  if (loading) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading learning history...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Learning History & Revision
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            আগের কথোপকথন, ভয়েস রেকর্ডিং, ভুলের তালিকা ও ব্যাকআপ এক্সপোর্ট।
          </p>
        </div>
        <button
          type="button"
          onClick={() => void exportLearningData()}
          className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-sm font-medium inline-flex items-center gap-2 self-start sm:self-auto"
        >
          <Download className="w-4 h-4" />
          <span>Export Data (JSON)</span>
        </button>
      </div>

      {error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}

      {/* Sub-Tabs */}
      <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
        {(
          [
            ['conversations', `Conversations (${conversations.length})`],
            ['recordings', `Voice Recordings (${recordings.length})`],
            ['corrections', `Mistakes (${corrections.filter((c) => c.hasMistake).length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              tab === key
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'conversations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-3">
            {conversations.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-sm text-slate-500">
                No speaking sessions saved yet.
              </div>
            ) : (
              conversations.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-2xl bg-white dark:bg-slate-900 border p-4 flex items-center justify-between gap-3 ${
                    selectedConv?.id === c.id
                      ? 'border-teal-600'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void openConversation(c.id)}
                    className="flex-1 text-left min-w-0"
                  >
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {c.topic}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {c.mode} · {new Date(c.startedAt).toLocaleDateString()} · {Math.round(c.durationSeconds / 60)}m
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteConversation(c.id)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600"
                    aria-label="Delete conversation"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="lg:col-span-7">
            {selectedConv ? (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Transcript · {selectedConv.topic}
                </h2>
                <div className="space-y-3 max-h-[50vh] overflow-y-auto">
                  {(selectedConv.transcripts || []).map((t) => (
                    <div
                      key={t.id}
                      className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 text-sm"
                    >
                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                        {t.speaker === 'user' ? 'You' : 'Maya'} ·{' '}
                        {new Date(t.createdAt).toLocaleTimeString()}
                      </p>
                      <p className="text-slate-900 dark:text-slate-100">{t.englishText}</p>
                      {t.correction && t.correction.hasMistake && (
                        <p className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                          Corrected: {t.correction.correctSentence}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-sm text-slate-500">
                Select any conversation to read the full transcript and corrections.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'recordings' && (
        <div className="space-y-3">
          {recordings.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-sm text-slate-500">
              No voice recordings saved yet.
            </div>
          ) : (
            recordings.map((rec) => (
              <div
                key={rec.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => void toggleRecordingPlayback(rec)}
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white flex items-center justify-center shrink-0"
                    aria-label={playingRecId === rec.id ? 'Stop playback' : 'Play recording'}
                  >
                    {playingRecId === rec.id ? (
                      <Square className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {rec.transcript || 'Voice Recording'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {new Date(rec.createdAt).toLocaleString()} · {Math.round(rec.durationMs / 1000)}s
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void deleteRecording(rec.id)}
                  className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:text-red-600 flex items-center justify-center shrink-0"
                  aria-label="Delete voice recording"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'corrections' && (
        <div className="space-y-4">
          {corrections.filter((c) => c.hasMistake).length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-sm text-slate-500">
              No mistakes logged yet for revision.
            </div>
          ) : (
            corrections
              .filter((c) => c.hasMistake)
              .map((c) => (
                <article
                  key={c.id}
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-2.5 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {c.mistakeCategory.replace('_', ' ')} · {new Date(c.createdAt).toLocaleDateString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => void toggleCorrectionMastered(c)}
                      className={`min-h-[36px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                        c.mastered
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{c.mastered ? 'Mastered' : 'Mark Mastered'}</span>
                    </button>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    Original: <span className="text-slate-800 dark:text-slate-200">{c.originalSentence}</span>
                  </p>
                  <p className="text-emerald-700 dark:text-emerald-400 font-medium">
                    Correct: {c.correctSentence}
                  </p>
                  <p className="text-slate-700 dark:text-slate-300">{c.bengaliExplanation}</p>
                </article>
              ))
          )}
        </div>
      )}
    </div>
  );
};
