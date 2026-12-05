import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneOff,
  Play,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  ConversationSession,
  CorrectionItem,
  TranscriptEntry,
  UserSettings,
} from '../../shared/types';
import { apiFetch, getAuthToken } from '../lib/api';
import {
  blobToBase64,
  decodePcm24kToBuffer,
  float32ToPcmBase64,
  playAudioBase64,
  speakBrowserFallback,
  stopActiveAudio,
} from '../lib/audioUtils';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface SpeakingCoachProps {
  settings: UserSettings;
  onSessionUpdated: () => void;
}

const TEACHER_PORTRAIT_URL = '/src/assets/images/teacher_avatar_portrait_1796405642768.jpg';

const BEGINNER_TOPICS = [
  'Daily Routine & Morning Habits',
  'Introducing Myself Simply',
  'Talking About Yesterday (Past Tense Check)',
  'Asking Polite Questions',
  'Ordering Food & Shopping',
];

const PRO_TOPICS = [
  'Greeting a New Retouching Client',
  'Discussing Product Photo Specifications',
  'Explaining Natural Skin Retouching',
  'Negotiating Price & Turnaround Time',
  'Handling Client Revision Requests',
];

interface DiffToken {
  text: string;
  type: 'same' | 'removed' | 'added';
}

function computeWordDiff(original: string, corrected: string): DiffToken[] {
  const a = original.trim().split(/\s+/).filter(Boolean);
  const b = corrected.trim().split(/\s+/).filter(Boolean);
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i].toLowerCase() === b[j].toLowerCase()) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const tokens: DiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i].toLowerCase() === b[j].toLowerCase()) {
      tokens.push({ text: b[j], type: 'same' });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      tokens.push({ text: a[i], type: 'removed' });
      i++;
    } else {
      tokens.push({ text: b[j], type: 'added' });
      j++;
    }
  }
  while (i < m) {
    tokens.push({ text: a[i++], type: 'removed' });
  }
  while (j < n) {
    tokens.push({ text: b[j++], type: 'added' });
  }
  return tokens;
}

export const SpeakingCoach: React.FC<SpeakingCoachProps> = ({ settings, onSessionUpdated }) => {
  const isOnline = useOnlineStatus();
  const [voiceMode, setVoiceMode] = useState<'coach' | 'live'>('coach');
  const [selectedTopic, setSelectedTopic] = useState<string>(
    settings.learningMode === 'professional' ? PRO_TOPICS[0] : BEGINNER_TOPICS[0]
  );
  const [conversation, setConversation] = useState<ConversationSession | null>(null);
  const [messages, setMessages] = useState<TranscriptEntry[]>([]);
  const [lastTeacherAudio, setLastTeacherAudio] = useState<string | null>(null);
  const [lastTeacherText, setLastTeacherText] = useState<string>('');

  const [status, setStatus] = useState<
    'idle' | 'starting' | 'recording' | 'processing' | 'speaking' | 'live_active'
  >('idle');
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [autoStopOnSilence, setAutoStopOnSilence] = useState(true);
  const [micLevel, setMicLevel] = useState(0);
  const [livePreviewCaption, setLivePreviewCaption] = useState('');
  const [error, setError] = useState<string>('');
  const [micPermissionError, setMicPermissionError] = useState<string>('');
  const [typedInput, setTypedInput] = useState('');
  const [showTextInput, setShowTextInput] = useState(false);
  const [avatarError, setAvatarError] = useState(false);

  const [repeatingCorrectionId, setRepeatingCorrectionId] = useState<number | null>(null);
  const [repeatResult, setRepeatResult] = useState<
    Record<number, { spokenText: string; passed: boolean; feedbackBn: string }>
  >({});

  // Refs for MediaRecorder, VAD, SpeechRecognition, and Live WebSocket
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const vadRafRef = useRef<number | null>(null);
  const vadCtxRef = useRef<AudioContext | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const repeatTargetRef = useRef<{ correctionId: number; sentence: string } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Live API refs
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveInputCtxRef = useRef<AudioContext | null>(null);
  const liveOutputCtxRef = useRef<AudioContext | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const liveConvIdRef = useRef<number | null>(null);
  const activeOutputSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const livePausedRef = useRef(false);
  const liveMicEnabledRef = useRef(true);
  const [livePaused, setLivePaused] = useState(false);
  const [liveMicEnabled, setLiveMicEnabled] = useState(true);
  const [liveUserDraft, setLiveUserDraft] = useState('');
  const [liveTeacherDraft, setLiveTeacherDraft] = useState('');

  const topics = settings.learningMode === 'professional' ? PRO_TOPICS : BEGINNER_TOPICS;

  useEffect(() => {
    setSelectedTopic(settings.learningMode === 'professional' ? PRO_TOPICS[0] : BEGINNER_TOPICS[0]);
  }, [settings.learningMode]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveUserDraft, liveTeacherDraft]);

  useEffect(() => {
    return () => {
      stopActiveAudio();
      cleanupLiveCall();
      cleanupVad();
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const cleanupVad = () => {
    if (vadRafRef.current) {
      cancelAnimationFrame(vadRafRef.current);
      vadRafRef.current = null;
    }
    if (vadCtxRef.current) {
      void vadCtxRef.current.close().catch(() => {});
      vadCtxRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    setMicLevel(0);
  };

  const playTeacherVoice = async (audioBase64: string | null, fallbackText: string) => {
    setStatus('speaking');
    try {
      if (audioBase64) {
        const rate = settings.speechSpeed === 'slow' ? 0.92 : 1.0;
        await playAudioBase64(audioBase64, 'audio/wav', rate);
      } else if (fallbackText) {
        await speakBrowserFallback(fallbackText, settings.speechSpeed === 'slow' ? 0.84 : 0.96);
      }
    } catch {
      await speakBrowserFallback(fallbackText, settings.speechSpeed === 'slow' ? 0.84 : 0.96);
    } finally {
      setStatus((prev) => (prev === 'speaking' ? 'idle' : prev));
    }
  };

  const startNewConversation = async (topicOverride?: string) => {
    if (!isOnline) {
      setError('You are offline. Voice conversation requires an internet connection.');
      return;
    }
    stopActiveAudio();
    setError('');
    setMicPermissionError('');
    setStatus('starting');

    const chosenTopic = topicOverride || selectedTopic;
    if (topicOverride) setSelectedTopic(topicOverride);

    try {
      const res = await apiFetch<{
        conversation: ConversationSession;
        teacherMessage: TranscriptEntry;
        audioBase64: string | null;
      }>('/api/speaking/start', {
        method: 'POST',
        body: JSON.stringify({ topic: chosenTopic, withVoice: true }),
      });

      setConversation(res.conversation);
      setMessages([res.teacherMessage]);
      setLastTeacherAudio(res.audioBase64);
      setLastTeacherText(res.teacherMessage.englishText);
      onSessionUpdated();
      await playTeacherVoice(res.audioBase64, res.teacherMessage.englishText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start conversation.');
      setStatus('idle');
    }
  };

  const clearConversation = () => {
    stopActiveAudio();
    cleanupLiveCall();
    cleanupVad();
    setConversation(null);
    setMessages([]);
    setLastTeacherAudio(null);
    setLastTeacherText('');
    setRepeatResult({});
    setLivePreviewCaption('');
    setError('');
    setStatus('idle');
  };

  const handleRepeatLastResponse = async () => {
    if (!lastTeacherText) return;
    if (lastTeacherAudio) {
      await playTeacherVoice(lastTeacherAudio, lastTeacherText);
      return;
    }
    setStatus('speaking');
    try {
      const res = await apiFetch<{ audioBase64: string | null }>('/api/speaking/tts', {
        method: 'POST',
        body: JSON.stringify({ text: lastTeacherText }),
      });
      setLastTeacherAudio(res.audioBase64);
      await playTeacherVoice(res.audioBase64, lastTeacherText);
    } catch {
      await speakBrowserFallback(lastTeacherText, settings.speechSpeed === 'slow' ? 0.84 : 0.96);
      setStatus('idle');
    }
  };

  const speakSentence = async (text: string) => {
    if (!text) return;
    setStatus('speaking');
    try {
      const res = await apiFetch<{ audioBase64: string | null }>('/api/speaking/tts', {
        method: 'POST',
        body: JSON.stringify({ text, speed: 'slow' }),
      });
      await playTeacherVoice(res.audioBase64, text);
    } catch {
      await speakBrowserFallback(text, 0.82);
      setStatus('idle');
    }
  };

  const stopRecording = () => {
    cleanupVad();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      setStatus('processing');
      mediaRecorderRef.current.stop();
    }
  };

  const startRecording = async (repeatTarget?: { correctionId: number; sentence: string }) => {
    if (!isOnline) {
      setError('Internet connection required for speech transcription and AI feedback.');
      return;
    }
    stopActiveAudio();
    setError('');
    setMicPermissionError('');
    setLivePreviewCaption('');

    let activeConv = conversation;
    if (!activeConv && !repeatTarget) {
      setStatus('starting');
      try {
        const res = await apiFetch<{
          conversation: ConversationSession;
          teacherMessage: TranscriptEntry;
          audioBase64: string | null;
        }>('/api/speaking/start', {
          method: 'POST',
          body: JSON.stringify({ topic: selectedTopic, withVoice: false }),
        });
        activeConv = res.conversation;
        setConversation(res.conversation);
        setMessages([res.teacherMessage]);
        setLastTeacherText(res.teacherMessage.englishText);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to initialize session.');
        setStatus('idle');
        return;
      }
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicPermissionError('Your browser does not support microphone recording.');
      setStatus('idle');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      audioChunksRef.current = [];
      repeatTargetRef.current = repeatTarget || null;
      if (repeatTarget) setRepeatingCorrectionId(repeatTarget.correctionId);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        cleanupVad();
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        const durationMs = Date.now() - recordStartRef.current;
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || mimeType || 'audio/webm',
        });

        if (blob.size < 400) {
          setError('Recording was too short. Please tap the mic and speak clearly.');
          setRepeatingCorrectionId(null);
          setStatus('idle');
          return;
        }

        await processRecordedBlob(blob, durationMs, activeConv?.id);
      };

      mediaRecorderRef.current = recorder;
      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 250);

      // Optional live speech subtitle preview while MediaRecorder records audio
      const SpeechRecCtor =
        (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

      if (SpeechRecCtor) {
        try {
          const rec = new SpeechRecCtor() as {
            lang: string;
            interimResults: boolean;
            continuous: boolean;
            onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
            onerror: () => void;
            start: () => void;
            stop: () => void;
          };
          rec.lang = 'en-US';
          rec.interimResults = true;
          rec.continuous = true;
          rec.onresult = (event) => {
            let text = '';
            for (let idx = 0; idx < event.results.length; idx++) {
              text += event.results[idx][0].transcript + ' ';
            }
            setLivePreviewCaption(text.trim());
          };
          rec.onerror = () => {};
          rec.start();
          speechRecRef.current = rec;
        } catch {
          // Ignore if browser restricts concurrent recognition
        }
      }

      // Live volume meter + optional hands-free auto-stop after 1.8s silence once speech begins
      try {
        const vadCtx = new AudioContext();
        vadCtxRef.current = vadCtx;
        const src = vadCtx.createMediaStreamSource(stream);
        const analyser = vadCtx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        let speechDetected = false;
        let silenceStartedAt: number | null = null;

        const monitor = () => {
          if (recorder.state !== 'recording') return;
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const normalized = Math.min(1, rms * 6);
          setMicLevel(normalized);

          if (rms > 0.032) {
            speechDetected = true;
            silenceStartedAt = null;
          } else if (autoStopOnSilence && speechDetected) {
            if (silenceStartedAt === null) {
              silenceStartedAt = Date.now();
            } else if (Date.now() - silenceStartedAt > 1800 && Date.now() - recordStartRef.current > 1400) {
              stopRecording();
              return;
            }
          }
          vadRafRef.current = requestAnimationFrame(monitor);
        };
        vadRafRef.current = requestAnimationFrame(monitor);
      } catch {
        // AudioContext meter unavailable; manual stop still works
      }

      recorder.start();
      setStatus('recording');
    } catch (err) {
      const msg =
        err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
          ? 'Microphone access was denied. Please allow microphone permission in your Android/Chrome site settings and try again.'
          : 'Could not access microphone. Please check if another app is using it.';
      setMicPermissionError(msg);
      setRepeatingCorrectionId(null);
      setStatus('idle');
    }
  };

  const processRecordedBlob = async (blob: Blob, durationMs: number, convId?: number) => {
    setStatus('processing');
    const fallbackText = livePreviewCaption.trim();
    setLivePreviewCaption('');
    try {
      const audioBase64 = await blobToBase64(blob);
      const audioMimeType = blob.type || 'audio/webm';

      if (repeatTargetRef.current) {
        const target = repeatTargetRef.current;
        repeatTargetRef.current = null;
        const res = await apiFetch<{
          spokenText: string;
          passed: boolean;
          feedbackBn: string;
        }>('/api/speaking/repeat-check', {
          method: 'POST',
          body: JSON.stringify({
            correctionId: target.correctionId,
            targetSentence: target.sentence,
            audioBase64,
            audioMimeType,
            spokenText: fallbackText,
          }),
        });
        setRepeatResult((prev) => ({ ...prev, [target.correctionId]: res }));
        if (res.passed) {
          setMessages((prev) =>
            prev.map((m) =>
              m.correction && m.correction.id === target.correctionId
                ? { ...m, correction: { ...m.correction, mastered: true } }
                : m
            )
          );
        }
        setRepeatingCorrectionId(null);
        setStatus('idle');
        onSessionUpdated();
        return;
      }

      const targetConvId = convId || conversation?.id;
      if (!targetConvId) throw new Error('No active conversation.');

      const turn = await apiFetch<{
        userMessage: TranscriptEntry;
        teacherMessage: TranscriptEntry;
        teacherAudioBase64: string | null;
      }>('/api/speaking/turn', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: targetConvId,
          audioBase64,
          audioMimeType,
          durationMs,
          userText: fallbackText || undefined,
          withVoice: true,
        }),
      });

      setMessages((prev) => [...prev, turn.userMessage, turn.teacherMessage]);
      setLastTeacherAudio(turn.teacherAudioBase64);
      setLastTeacherText(turn.teacherMessage.englishText);
      onSessionUpdated();
      await playTeacherVoice(turn.teacherAudioBase64, turn.teacherMessage.englishText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process your voice.');
      setRepeatingCorrectionId(null);
      setStatus('idle');
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = typedInput.trim();
    if (!text || status !== 'idle') return;
    if (!isOnline) {
      setError('Internet connection required for AI teacher responses.');
      return;
    }

    setError('');
    setTypedInput('');
    setStatus('processing');
    try {
      let targetConv = conversation;
      if (!targetConv) {
        const started = await apiFetch<{
          conversation: ConversationSession;
          teacherMessage: TranscriptEntry;
        }>('/api/speaking/start', {
          method: 'POST',
          body: JSON.stringify({ topic: selectedTopic, withVoice: false }),
        });
        targetConv = started.conversation;
        setConversation(started.conversation);
        setMessages([started.teacherMessage]);
      }

      const turn = await apiFetch<{
        userMessage: TranscriptEntry;
        teacherMessage: TranscriptEntry;
        teacherAudioBase64: string | null;
      }>('/api/speaking/turn', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: targetConv.id,
          userText: text,
          withVoice: true,
        }),
      });

      setMessages((prev) => [...prev, turn.userMessage, turn.teacherMessage]);
      setLastTeacherAudio(turn.teacherAudioBase64);
      setLastTeacherText(turn.teacherMessage.englishText);
      onSessionUpdated();
      await playTeacherVoice(turn.teacherAudioBase64, turn.teacherMessage.englishText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
      setStatus('idle');
    }
  };

  // Real-time Gemini Live Call controls
  const cleanupLiveCall = () => {
    activeOutputSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    activeOutputSourcesRef.current = [];
    if (liveProcessorRef.current) {
      liveProcessorRef.current.disconnect();
      liveProcessorRef.current = null;
    }
    if (liveStreamRef.current) {
      liveStreamRef.current.getTracks().forEach((t) => t.stop());
      liveStreamRef.current = null;
    }
    if (liveInputCtxRef.current) {
      void liveInputCtxRef.current.close().catch(() => {});
      liveInputCtxRef.current = null;
    }
    if (liveOutputCtxRef.current) {
      void liveOutputCtxRef.current.close().catch(() => {});
      liveOutputCtxRef.current = null;
    }
    if (liveWsRef.current) {
      try {
        liveWsRef.current.close();
      } catch {
        // ignore
      }
      liveWsRef.current = null;
    }
    nextStartTimeRef.current = 0;
  };

  const startLiveCall = async () => {
    if (!isOnline) {
      setError('Live voice call requires an active internet connection.');
      return;
    }
    stopActiveAudio();
    setError('');
    setMicPermissionError('');
    livePausedRef.current = false;
    liveMicEnabledRef.current = true;
    setLivePaused(false);
    setLiveMicEnabled(true);
    setStatus('starting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      liveStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      liveInputCtxRef.current = inputCtx;
      liveOutputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
      liveWsRef.current = ws;

      let userAcc = '';
      let teacherAcc = '';

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            token: getAuthToken(),
            topic: selectedTopic,
          })
        );
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as {
          type: string;
          conversationId?: number;
          data?: string;
          text?: string;
          message?: string;
        };

        if (msg.type === 'ready') {
          liveConvIdRef.current = msg.conversationId || null;
          setStatus('live_active');

          const source = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          liveProcessorRef.current = processor;

          processor.onaudioprocess = (e) => {
            if (
              ws.readyState !== WebSocket.OPEN ||
              livePausedRef.current ||
              !liveMicEnabledRef.current
            ) {
              return;
            }
            const pcmBase64 = float32ToPcmBase64(e.inputBuffer.getChannelData(0));
            ws.send(JSON.stringify({ type: 'audio', audio: pcmBase64 }));
          };

          source.connect(processor);
          processor.connect(inputCtx.destination);
        } else if (msg.type === 'audio' && msg.data && liveOutputCtxRef.current) {
          if (livePausedRef.current) return;
          const ctx = liveOutputCtxRef.current;
          const buffer = decodePcm24kToBuffer(ctx, msg.data);
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          src.connect(ctx.destination);
          const startAt = Math.max(ctx.currentTime, nextStartTimeRef.current);
          src.start(startAt);
          nextStartTimeRef.current = startAt + buffer.duration;
          activeOutputSourcesRef.current.push(src);
          src.onended = () => {
            activeOutputSourcesRef.current = activeOutputSourcesRef.current.filter((s) => s !== src);
          };
        } else if (msg.type === 'interrupted') {
          activeOutputSourcesRef.current.forEach((s) => {
            try {
              s.stop();
            } catch {
              // ignore
            }
          });
          activeOutputSourcesRef.current = [];
          if (liveOutputCtxRef.current) {
            nextStartTimeRef.current = liveOutputCtxRef.current.currentTime;
          }
        } else if (msg.type === 'inputTranscript' && msg.text) {
          userAcc += msg.text;
          setLiveUserDraft(userAcc);
        } else if (msg.type === 'outputTranscript' && msg.text) {
          teacherAcc += msg.text;
          setLiveTeacherDraft(teacherAcc);
        } else if (msg.type === 'turnComplete') {
          const finalUser = userAcc.trim();
          const finalTeacher = teacherAcc.trim();
          const convId = liveConvIdRef.current;
          if (finalUser) {
            const tempId = Date.now();
            setMessages((prev) => [
              ...prev,
              {
                id: tempId,
                conversationId: convId || 0,
                speaker: 'user',
                englishText: finalUser,
                bengaliNote: '',
                audioRecordingId: null,
                createdAt: new Date().toISOString(),
              },
            ]);
            if (convId) {
              void apiFetch<{ id: number; correction: CorrectionItem | null }>(
                '/api/speaking/log-live-turn',
                {
                  method: 'POST',
                  body: JSON.stringify({ conversationId: convId, speaker: 'user', englishText: finalUser }),
                }
              )
                .then((logged) => {
                  if (logged.correction) {
                    setMessages((prev) =>
                      prev.map((m) => (m.id === tempId ? { ...m, correction: logged.correction } : m))
                    );
                  }
                })
                .catch(() => {});
            }
          }
          if (finalTeacher) {
            setMessages((prev) => [
              ...prev,
              {
                id: Date.now() + 1,
                conversationId: convId || 0,
                speaker: 'teacher',
                englishText: finalTeacher,
                bengaliNote: '',
                audioRecordingId: null,
                createdAt: new Date().toISOString(),
              },
            ]);
            setLastTeacherText(finalTeacher);
            if (convId) {
              void apiFetch('/api/speaking/log-live-turn', {
                method: 'POST',
                body: JSON.stringify({ conversationId: convId, speaker: 'teacher', englishText: finalTeacher }),
              }).catch(() => {});
            }
          }
          userAcc = '';
          teacherAcc = '';
          setLiveUserDraft('');
          setLiveTeacherDraft('');
          onSessionUpdated();
        } else if (msg.type === 'error') {
          setError(msg.message || 'Live voice error occurred. You can switch to Coach Turn Mode.');
          cleanupLiveCall();
          setStatus('idle');
        }
      };

      ws.onerror = () => {
        setError('Live voice connection interrupted. Try Coach Mode for turn-by-turn voice + audio correction.');
        cleanupLiveCall();
        setStatus('idle');
      };

      ws.onclose = () => {
        setStatus((prev) => (prev === 'live_active' ? 'idle' : prev));
      };
    } catch (err) {
      const msg =
        err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
          ? 'Microphone permission denied. Please enable microphone access for this site.'
          : 'Unable to start live voice call.';
      setMicPermissionError(msg);
      cleanupLiveCall();
      setLivePaused(false);
      setLiveMicEnabled(true);
      setStatus('idle');
    }
  };

  const toggleLivePause = () => {
    const paused = !livePausedRef.current;
    livePausedRef.current = paused;
    setLivePaused(paused);
    if (paused) {
      activeOutputSourcesRef.current.forEach((source) => {
        try {
          source.stop();
        } catch {
          // Source may already have ended.
        }
      });
      activeOutputSourcesRef.current = [];
      if (liveOutputCtxRef.current) {
        nextStartTimeRef.current = liveOutputCtxRef.current.currentTime;
      }
    }
  };

  const toggleLiveMic = () => {
    const enabled = !liveMicEnabledRef.current;
    liveMicEnabledRef.current = enabled;
    setLiveMicEnabled(enabled);
    liveStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = enabled;
    });
  };

  const stopLiveCall = () => {
    cleanupLiveCall();
    livePausedRef.current = false;
    liveMicEnabledRef.current = true;
    setLivePaused(false);
    setLiveMicEnabled(true);
    setLiveUserDraft('');
    setLiveTeacherDraft('');
    setStatus('idle');
    onSessionUpdated();
  };

  const renderCorrectionCard = (c: CorrectionItem) => {
    const repeatState = repeatResult[c.id];
    const isRecordingRepeat = repeatingCorrectionId === c.id && status === 'recording';
    const diffTokens = c.hasMistake ? computeWordDiff(c.originalSentence, c.correctSentence) : [];

    return (
      <div className="mt-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`text-xs font-semibold tracking-wide ${
              c.hasMistake
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {c.hasMistake
              ? `Teacher Caught a Mistake · ${c.mistakeCategory.replace('_', ' ')}`
              : 'Great English · No Mistake Found'}
          </span>
          {c.mastered && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Mastered
            </span>
          )}
        </div>

        {/* Word-by-word visual mistake diff */}
        {c.hasMistake && diffTokens.length > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              EXACT CORRECTION HIGHLIGHT:
            </p>
            <p className="leading-relaxed flex flex-wrap gap-x-1.5 gap-y-1">
              {diffTokens.map((tok, idx) =>
                tok.type === 'removed' ? (
                  <span
                    key={idx}
                    className="line-through text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/50 px-1 rounded"
                  >
                    {tok.text}
                  </span>
                ) : tok.type === 'added' ? (
                  <span
                    key={idx}
                    className="font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-1 rounded"
                  >
                    {tok.text}
                  </span>
                ) : (
                  <span key={idx} className="text-slate-800 dark:text-slate-200">
                    {tok.text}
                  </span>
                )
              )}
            </p>
          </div>
        )}

        <div>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            MY ORIGINAL SENTENCE:
          </p>
          <p className="text-slate-800 dark:text-slate-200 mt-0.5">{c.originalSentence}</p>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              CORRECT SENTENCE:
            </p>
            <button
              type="button"
              onClick={() => void speakSentence(c.correctSentence)}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline min-h-[32px] px-2"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Listen</span>
            </button>
          </div>
          <p className="text-slate-900 dark:text-slate-100 font-medium mt-0.5">{c.correctSentence}</p>
        </div>

        <div>
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            BENGALI EXPLANATION:
          </p>
          <p className="text-slate-700 dark:text-slate-300 mt-0.5 leading-relaxed">
            {c.bengaliExplanation}
          </p>
        </div>

        {c.pronunciationNotes && (
          <div>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              PRONUNCIATION NOTES:
            </p>
            <p className="text-slate-600 dark:text-slate-400 mt-0.5">{c.pronunciationNotes}</p>
          </div>
        )}

        {c.exampleSentence && (
          <div>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">EXAMPLE:</p>
            <p className="text-slate-700 dark:text-slate-300 mt-0.5">{c.exampleSentence}</p>
          </div>
        )}

        {c.hasMistake && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">PRACTICE:</p>
            <p className="text-slate-700 dark:text-slate-300 mt-0.5">{c.practicePrompt}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {!isRecordingRepeat ? (
                <button
                  type="button"
                  disabled={status !== 'idle'}
                  onClick={() =>
                    void startRecording({ correctionId: c.id, sentence: c.correctSentence })
                  }
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>Say Corrected Sentence</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop & Check</span>
                </button>
              )}
            </div>
            {repeatState && (
              <div className="mt-2 text-xs">
                <p className="text-slate-600 dark:text-slate-400">
                  You said: “{repeatState.spokenText}”
                </p>
                <p
                  className={
                    repeatState.passed
                      ? 'text-emerald-700 dark:text-emerald-400 font-medium mt-0.5'
                      : 'text-amber-700 dark:text-amber-400 font-medium mt-0.5'
                  }
                >
                  {repeatState.feedbackBn}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Controls Bar */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {!avatarError ? (
              <img
                src={TEACHER_PORTRAIT_URL}
                alt="Teacher Maya"
                referrerPolicy="no-referrer"
                onError={() => setAvatarError(true)}
                className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-teal-700 text-white flex items-center justify-center font-semibold shrink-0">
                M
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Speak with Maya (AI Teacher)
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {settings.learningMode === 'professional'
                  ? 'Mode B: Client & Retouching'
                  : 'Mode A: Beginner Everyday'}{' '}
                · {settings.speechSpeed === 'slow' ? 'Slow & Clear Voice' : 'Normal Voice'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => {
                  if (status === 'live_active') stopLiveCall();
                  setVoiceMode('coach');
                }}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  voiceMode === 'coach'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Teacher Coach Mode
              </button>
              <button
                type="button"
                onClick={() => {
                  stopActiveAudio();
                  setVoiceMode('live');
                }}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  voiceMode === 'live'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Live Voice Call
              </button>
            </div>
          </div>
        </div>

        {/* Topic Selection + Session Actions */}
        <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <label
              htmlFor="topic-select"
              className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0"
            >
              Lesson:
            </label>
            <select
              id="topic-select"
              value={selectedTopic}
              onChange={(e) => setSelectedTopic(e.target.value)}
              className="min-h-[44px] flex-1 min-w-0 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            >
              {topics.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {voiceMode === 'coach' && (
              <>
                <button
                  type="button"
                  onClick={() => setAutoStopOnSilence((v) => !v)}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium whitespace-nowrap ${
                    autoStopOnSilence
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Hands-Free: {autoStopOnSilence ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  disabled={status !== 'idle'}
                  onClick={() => void startNewConversation()}
                  className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs sm:text-sm font-medium whitespace-nowrap"
                >
                  {conversation ? 'New Topic' : 'Start with Maya'}
                </button>
              </>
            )}
            {lastTeacherText && (
              <button
                type="button"
                disabled={status === 'recording' || status === 'processing'}
                onClick={() => void handleRepeatLastResponse()}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Repeat</span>
              </button>
            )}
            {(conversation || messages.length > 0) && (
              <button
                type="button"
                onClick={clearConversation}
                className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 text-slate-600 dark:text-slate-300 hover:text-red-600 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-medium"
                aria-label="Clear conversation"
              >
                <Trash2 className="w-4 h-4" />
                <span className="hidden sm:inline">Clear</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {micPermissionError && (
        <div
          role="alert"
          className="rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-4 text-sm text-red-800 dark:text-red-200"
        >
          <p className="font-semibold">Microphone Permission Needed</p>
          <p className="mt-1">{micPermissionError}</p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError('')}
            className="text-xs font-semibold underline shrink-0 min-h-[32px]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Conversation Transcript Stage */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-6 min-h-[320px] max-h-[56vh] overflow-y-auto space-y-5">
        {messages.length === 0 && !liveUserDraft && !liveTeacherDraft ? (
          <div className="py-6 max-w-xl mx-auto space-y-5">
            <div className="text-center space-y-2">
              <p className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                Practice Speaking with Your Personal AI Teacher
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                আপনি ইংরেজিতে কথা বলুন — কোথাও ভুল করলে মায়া সাথে সাথে মুখে এবং বাংলা ব্যাখ্যায় ভুলটি ধরিয়ে দিয়ে সঠিক বাক্যটি শিখিয়ে দেবেন।
              </p>
            </div>

            {voiceMode === 'coach' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {topics.slice(0, 4).map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    disabled={status !== 'idle'}
                    onClick={() => void startNewConversation(topic)}
                    className="min-h-[48px] p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-teal-600 text-left transition-colors"
                  >
                    <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                      Start Guided Talk
                    </p>
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                      {topic}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.speaker === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[92%] sm:max-w-[82%] rounded-2xl p-4 ${
                  msg.speaker === 'user'
                    ? 'bg-teal-700 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                }`}
              >
                <div className="flex items-center justify-between gap-4 mb-1">
                  <span
                    className={`text-xs font-medium ${
                      msg.speaker === 'user'
                        ? 'text-teal-100'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {msg.speaker === 'user' ? 'You' : 'Maya (Teacher)'}
                  </span>
                  {msg.speaker === 'teacher' && (
                    <button
                      type="button"
                      onClick={() => void speakSentence(msg.englishText)}
                      className="inline-flex items-center gap-1 text-xs text-teal-700 dark:text-teal-400 hover:underline min-h-[28px]"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Play</span>
                    </button>
                  )}
                </div>
                <p className="text-sm sm:text-base leading-relaxed">{msg.englishText}</p>
                {msg.bengaliNote && (
                  <p className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {msg.bengaliNote}
                  </p>
                )}
              </div>

              {msg.speaker === 'user' && msg.correction && (
                <div className="w-full max-w-[96%] sm:max-w-[86%]">
                  {renderCorrectionCard(msg.correction)}
                </div>
              )}
            </div>
          ))
        )}

        {liveUserDraft && (
          <div className="flex flex-col items-end">
            <div className="max-w-[85%] rounded-2xl p-4 bg-teal-700/80 text-white">
              <p className="text-xs text-teal-100 mb-1">You (listening...)</p>
              <p className="text-sm">{liveUserDraft}</p>
            </div>
          </div>
        )}

        {liveTeacherDraft && (
          <div className="flex flex-col items-start">
            <div className="max-w-[85%] rounded-2xl p-4 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100">
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">Maya (speaking...)</p>
              <p className="text-sm">{liveTeacherDraft}</p>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </section>

      {/* Bottom Microphone Thumb-Zone Dock */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
        <div className="flex flex-col items-center gap-3">
          {/* Active State Status Label + Live Audio Bars */}
          <div className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 flex items-center gap-2.5 min-h-[28px]">
            {status === 'recording' && (
              <>
                <div className="flex items-end gap-0.5 h-5" aria-hidden="true">
                  {[0.5, 0.9, 1.0, 0.8, 0.4].map((mult, idx) => (
                    <span
                      key={idx}
                      className="w-1 rounded-full bg-red-600 dark:bg-red-400 transition-all duration-75"
                      style={{
                        height: `${Math.max(4, Math.round(micLevel * 20 * mult))}px`,
                      }}
                    />
                  ))}
                </div>
                <span className="text-red-600 dark:text-red-400 font-semibold">
                  Listening {autoStopOnSilence ? '· Auto-send on pause' : ''}
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  {String(Math.floor(recordSeconds / 60)).padStart(2, '0')}:
                  {String(recordSeconds % 60).padStart(2, '0')}
                </span>
              </>
            )}
            {status === 'processing' && (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-teal-700 dark:text-teal-400" />
                <span>Checking grammar & preparing Bengali correction...</span>
              </>
            )}
            {status === 'starting' && (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-teal-700 dark:text-teal-400" />
                <span>Connecting with Maya...</span>
              </>
            )}
            {status === 'speaking' && (
              <>
                <Volume2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>Maya is speaking...</span>
              </>
            )}
            {status === 'live_active' && (
              <span className="text-teal-700 dark:text-teal-400 font-semibold">
                {livePaused
                  ? 'Conversation paused'
                  : liveMicEnabled
                    ? 'Live voice active · Speak naturally'
                    : 'Microphone off · Maya can still speak'}
              </span>
            )}
            {status === 'idle' && (
              <span>
                {voiceMode === 'coach'
                  ? 'Tap microphone & speak English — Maya will catch mistakes & correct you'
                  : 'Tap call button to talk in real time with Maya'}
              </span>
            )}
          </div>

          {status === 'recording' && livePreviewCaption && (
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center max-w-md italic">
              “{livePreviewCaption}”
            </p>
          )}

          {/* Primary Mic / Live Call Button */}
          {voiceMode === 'coach' ? (
            <div className="flex items-center justify-center gap-4">
              {status === 'recording' ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="w-20 h-20 rounded-full bg-red-600 hover:bg-red-700 text-white shadow-lg flex items-center justify-center transition-transform active:scale-95"
                  aria-label="Stop recording and send"
                >
                  <Square className="w-8 h-8 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={status === 'processing' || status === 'starting'}
                  onClick={() => void startRecording()}
                  className="w-20 h-20 rounded-full bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 text-white shadow-lg flex items-center justify-center transition-transform active:scale-95"
                  aria-label="Start speaking"
                >
                  <Mic className="w-9 h-9" />
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-center gap-4">
              {status === 'live_active' ? (
                <button
                  type="button"
                  onClick={stopLiveCall}
                  className="min-h-[56px] px-8 rounded-full bg-red-600 hover:bg-red-700 text-white font-medium text-base shadow-lg inline-flex items-center gap-2.5"
                >
                  <PhoneOff className="w-5 h-5" />
                  <span>End Live Call</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={status === 'starting'}
                  onClick={() => void startLiveCall()}
                  className="min-h-[56px] px-8 rounded-full bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-medium text-base shadow-lg inline-flex items-center gap-2.5"
                >
                  <Phone className="w-5 h-5" />
                  <span>Start Live Voice Call</span>
                </button>
              )}
            </div>
          )}

          {voiceMode === 'live' && status === 'live_active' && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={toggleLivePause}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium inline-flex items-center gap-2"
                aria-pressed={livePaused}
              >
                {livePaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                <span>{livePaused ? 'Resume Conversation' : 'Pause Conversation'}</span>
              </button>
              <button
                type="button"
                onClick={toggleLiveMic}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium inline-flex items-center gap-2"
                aria-pressed={!liveMicEnabled}
              >
                {liveMicEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                <span>{liveMicEnabled ? 'Microphone On' : 'Microphone Off'}</span>
              </button>
            </div>
          )}

          {voiceMode === 'coach' && (
            <div className="w-full pt-1">
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowTextInput((v) => !v)}
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 min-h-[36px] px-3"
                >
                  {showTextInput ? 'Hide keyboard input' : 'Or type a sentence for Maya to check'}
                </button>
              </div>
              {showTextInput && (
                <form onSubmit={handleSendText} className="mt-2 flex items-center gap-2">
                  <input
                    type="text"
                    value={typedInput}
                    onChange={(e) => setTypedInput(e.target.value)}
                    placeholder="Type your English sentence here..."
                    className="flex-1 min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={status !== 'idle' || !typedInput.trim()}
                    className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white inline-flex items-center justify-center"
                    aria-label="Send sentence"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
