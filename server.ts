import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { Modality, type LiveServerMessage } from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import type {
  CorrectionItem,
  DailyScheduleBlock,
  DashboardSummary,
  GrammarLesson,
  ListeningExercise,
  ProgressReport,
  UserSettings,
  VocabularyWord,
  WeeklyTestResult,
} from './shared/types.ts';
import { createDatabaseBackup, getDb, getSettings } from './server/db.ts';
import {
  claimFirstRunPasscode,
  getAuthStatus,
  isEmailLoginEnabled,
  isEmailLoginReady,
  issueSessionToken,
  requireAuth,
  requestEmailLogin,
  updatePasscode,
  verifyPasscode,
  verifyEmailLoginToken,
  verifySessionToken,
} from './server/auth.ts';
import {
  analyzeAndRespondToTurn,
  buildTeacherSystemInstruction,
  evaluateGrammarPractice,
  evaluateWeeklyTestAI,
  generateConversationOpener,
  generateListeningExerciseAI,
  generateTeacherSpeech,
  generateVocabularyBatch,
  getAiClient,
} from './server/ai.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getRecentMistakes(limit = 6): Array<Pick<CorrectionItem, 'originalSentence' | 'correctSentence' | 'mistakeCategory'>> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT original_sentence, correct_sentence, mistake_category
       FROM corrections
       WHERE has_mistake = 1 AND mastered = 0
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(limit) as Array<{
    original_sentence: string;
    correct_sentence: string;
    mistake_category: CorrectionItem['mistakeCategory'];
  }>;

  return rows.map((r) => ({
    originalSentence: r.original_sentence,
    correctSentence: r.correct_sentence,
    mistakeCategory: r.mistake_category,
  }));
}

function mapCorrectionRow(r: Record<string, unknown>): CorrectionItem {
  return {
    id: Number(r.id),
    conversationId: r.conversation_id != null ? Number(r.conversation_id) : null,
    transcriptId: r.transcript_id != null ? Number(r.transcript_id) : null,
    originalSentence: String(r.original_sentence),
    correctSentence: String(r.correct_sentence),
    hasMistake: Boolean(r.has_mistake),
    mistakeCategory: r.mistake_category as CorrectionItem['mistakeCategory'],
    bengaliExplanation: String(r.bengali_explanation),
    exampleSentence: String(r.example_sentence),
    practicePrompt: String(r.practice_prompt),
    pronunciationNotes: String(r.pronunciation_notes || ''),
    mastered: Boolean(r.mastered),
    practiceCount: Number(r.practice_count || 0),
    createdAt: String(r.created_at),
  };
}

function mapWeeklyTestRow(r: Record<string, unknown>): WeeklyTestResult {
  return {
    id: Number(r.id),
    weekNumber: Number(r.week_number),
    takenAt: String(r.taken_at),
    overallScore: Number(r.overall_score),
    speakingScore: Number(r.speaking_score),
    grammarScore: Number(r.grammar_score),
    vocabularyScore: Number(r.vocabulary_score),
    listeningScore: Number(r.listening_score),
    sentenceScore: Number(r.sentence_score),
    pronunciationScore: Number(r.pronunciation_score),
    evaluation: JSON.parse(String(r.evaluation_json)),
  };
}

function computeStreakDays(dateKeys: string[]): number {
  if (dateKeys.length === 0) return 0;
  const uniqueDesc = Array.from(new Set(dateKeys)).sort((a, b) => b.localeCompare(a));
  const today = getTodayDateKey();
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  if (uniqueDesc[0] !== today && uniqueDesc[0] !== yesterday) {
    return 0;
  }

  let streak = 1;
  let current = new Date(uniqueDesc[0] + 'T00:00:00Z');
  for (let i = 1; i < uniqueDesc.length; i++) {
    const prev = new Date(current.getTime() - 86400000).toISOString().slice(0, 10);
    if (uniqueDesc[i] === prev) {
      streak += 1;
      current = new Date(prev + 'T00:00:00Z');
    } else {
      break;
    }
  }
  return streak;
}

function sendAiError(res: express.Response, err: unknown): void {
  const message = err instanceof Error ? err.message : 'Unexpected AI service error.';
  console.error('[AI Error]', message);
  const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
  res.status(status).json({ error: message });
}

function getPublicAppUrl(req: express.Request): string {
  const configuredUrl = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').trim();
  if (!configuredUrl && IS_PROD) {
    throw new Error('APP_URL must be configured for passwordless email sign-in.');
  }

  const appUrl = new URL(configuredUrl || `${req.protocol}://${req.get('host')}`);
  if (appUrl.protocol !== 'https:' && appUrl.protocol !== 'http:') {
    throw new Error('APP_URL must use HTTP or HTTPS.');
  }
  if (IS_PROD && appUrl.protocol !== 'https:') {
    throw new Error('APP_URL must use HTTPS in production.');
  }
  return appUrl.origin;
}

async function startServer(): Promise<void> {
  // Initialize SQLite database on boot
  getDb();
  try {
    createDatabaseBackup();
  } catch (err) {
    console.error('[Database backup] Automatic startup backup failed:', err);
  }
  const backupTimer = setInterval(() => {
    try {
      createDatabaseBackup();
    } catch (err) {
      console.error('[Database backup] Scheduled backup failed:', err);
    }
  }, 24 * 60 * 60 * 1000);
  backupTimer.unref();

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Public health & auth routes
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatus());
  });

  app.post('/api/auth/email/request', async (req, res) => {
    if (!isEmailLoginEnabled()) {
      res.status(404).json({ error: 'Email sign-in is not enabled.' });
      return;
    }
    if (!isEmailLoginReady()) {
      res.status(503).json({ error: 'Email sign-in is not fully configured on the server.' });
      return;
    }

    try {
      const email = typeof req.body?.email === 'string' ? req.body.email : '';
      await requestEmailLogin(email, getPublicAppUrl(req));
      res.json({
        ok: true,
        message: 'If this address is authorized, a sign-in link will arrive shortly.',
      });
    } catch (err) {
      console.error('[Email login] Could not send sign-in link:', err);
      res.status(502).json({ error: 'Could not send the sign-in email. Please try again later.' });
    }
  });

  app.post('/api/auth/email/verify', (req, res) => {
    if (!isEmailLoginEnabled()) {
      res.status(404).json({ error: 'Email sign-in is not enabled.' });
      return;
    }
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const sessionToken = verifyEmailLoginToken(token);
    if (!sessionToken) {
      res.status(401).json({ error: 'This sign-in link is invalid, expired, or already used.' });
      return;
    }
    res.json({ token: sessionToken });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (isEmailLoginEnabled()) {
      res.status(403).json({ error: 'Use your authorized email sign-in link.' });
      return;
    }
    try {
      const passcode = String(req.body?.passcode || '');
      const status = getAuthStatus();
      if (status.configured) {
        res.status(409).json({ error: 'Passcode is already configured. Please sign in.' });
        return;
      }
      const claimed = claimFirstRunPasscode(passcode);
      if (!claimed) {
        res.status(409).json({ error: 'Passcode setup is already locked.' });
        return;
      }
      const token = issueSessionToken();
      res.json({ token });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid passcode.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    if (isEmailLoginEnabled()) {
      res.status(403).json({ error: 'Use your authorized email sign-in link.' });
      return;
    }
    const passcode = String(req.body?.passcode || '');
    if (!verifyPasscode(passcode)) {
      res.status(401).json({ error: 'Incorrect passcode. Please try again.' });
      return;
    }
    const token = issueSessionToken();
    res.json({ token });
  });

  // Protected API routes
  app.post('/api/auth/change-passcode', requireAuth, (req, res) => {
    try {
      const currentPasscode = String(req.body?.currentPasscode || '');
      const newPasscode = String(req.body?.newPasscode || '');
      const updated = updatePasscode(currentPasscode, newPasscode);
      if (!updated) {
        res.status(401).json({ error: 'Current passcode is incorrect.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not update passcode.' });
    }
  });

  app.get('/api/dashboard', requireAuth, (_req, res) => {
    const db = getDb();
    const settings = getSettings(db);
    const today = getTodayDateKey();

    const todayRows = db
      .prepare('SELECT activity_type, SUM(duration_seconds) as sec FROM practice_sessions WHERE date_key = ? GROUP BY activity_type')
      .all(today) as Array<{ activity_type: string; sec: number }>;

    const todayMinutesByActivity: Record<string, number> = {
      speaking: 0,
      grammar: 0,
      vocabulary: 0,
      listening: 0,
      revision: 0,
    };
    let todayTotalSec = 0;
    for (const r of todayRows) {
      const mins = Math.round((Number(r.sec) / 60) * 10) / 10;
      todayMinutesByActivity[r.activity_type] = mins;
      todayTotalSec += Number(r.sec);
    }

    const totalSecRow = db
      .prepare('SELECT COALESCE(SUM(duration_seconds), 0) as total FROM practice_sessions')
      .get() as { total: number };
    const speakSecRow = db
      .prepare("SELECT COALESCE(SUM(duration_seconds), 0) as total FROM practice_sessions WHERE activity_type = 'speaking'")
      .get() as { total: number };

    const activeDates = db
      .prepare('SELECT DISTINCT date_key FROM practice_sessions WHERE duration_seconds > 0 ORDER BY date_key DESC')
      .all() as Array<{ date_key: string }>;
    const streakDays = computeStreakDays(activeDates.map((d) => d.date_key));

    const vocabStats = db
      .prepare(
        `SELECT
          COUNT(*) as total,
          COALESCE(SUM(CASE WHEN learned = 1 THEN 1 ELSE 0 END), 0) as learned,
          COALESCE(SUM(CASE WHEN saved = 1 THEN 1 ELSE 0 END), 0) as saved,
          COALESCE(SUM(CASE WHEN difficult = 1 THEN 1 ELSE 0 END), 0) as difficult
         FROM vocabulary`
      )
      .get() as { total: number; learned: number; saved: number; difficult: number };

    const grammarStats = db
      .prepare(
        `SELECT
          COUNT(*) as total,
          COALESCE(SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END), 0) as completed,
          AVG(CASE WHEN score IS NOT NULL THEN score END) as avg_score
         FROM lessons WHERE category = 'grammar'`
      )
      .get() as { total: number; completed: number; avg_score: number | null };

    const listeningStats = db
      .prepare(
        `SELECT
          COUNT(*) as total,
          COALESCE(SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END), 0) as completed
         FROM listening_exercises`
      )
      .get() as { total: number; completed: number };

    const unmasteredRow = db
      .prepare('SELECT COUNT(*) as cnt FROM corrections WHERE has_mistake = 1 AND mastered = 0')
      .get() as { cnt: number };

    const mistakeCatRows = db
      .prepare(
        `SELECT mistake_category as category, COUNT(*) as count
         FROM corrections
         WHERE has_mistake = 1
         GROUP BY mistake_category
         ORDER BY count DESC
         LIMIT 5`
      )
      .all() as Array<{ category: string; count: number }>;

    const testRows = db
      .prepare('SELECT * FROM weekly_tests ORDER BY taken_at DESC LIMIT 2')
      .all() as Array<Record<string, unknown>>;
    const latestWeeklyTest = testRows[0] ? mapWeeklyTestRow(testRows[0]) : null;
    const previousWeeklyTest = testRows[1] ? mapWeeklyTestRow(testRows[1]) : null;

    let daysSinceLastTest: number | null = null;
    let weeklyTestDue = true;
    if (latestWeeklyTest) {
      const diffMs = Date.now() - new Date(latestWeeklyTest.takenAt).getTime();
      daysSinceLastTest = Math.max(0, Math.floor(diffMs / 86400000));
      weeklyTestDue = daysSinceLastTest >= 7;
    }

    const dailyHistoryRows = db
      .prepare(
        `SELECT date_key, SUM(duration_seconds) as sec
         FROM practice_sessions
         GROUP BY date_key
         ORDER BY date_key DESC
         LIMIT 14`
      )
      .all() as Array<{ date_key: string; sec: number }>;

    const weeklyHistoryRows = db
      .prepare('SELECT week_number, overall_score, taken_at FROM weekly_tests ORDER BY week_number ASC')
      .all() as Array<{ week_number: number; overall_score: number; taken_at: string }>;

    const summary: DashboardSummary = {
      settings,
      todayDateKey: today,
      todayMinutesByActivity,
      todayTotalMinutes: Math.round((todayTotalSec / 60) * 10) / 10,
      totalLearningMinutes: Math.round((Number(totalSecRow.total) / 60) * 10) / 10,
      totalSpeakingMinutes: Math.round((Number(speakSecRow.total) / 60) * 10) / 10,
      streakDays,
      vocabTotal: Number(vocabStats.total),
      vocabLearned: Number(vocabStats.learned),
      vocabSaved: Number(vocabStats.saved),
      vocabDifficult: Number(vocabStats.difficult),
      grammarCompleted: Number(grammarStats.completed),
      grammarTotal: Number(grammarStats.total),
      grammarAvgScore: grammarStats.avg_score != null ? Math.round(Number(grammarStats.avg_score)) : null,
      listeningCompleted: Number(listeningStats.completed),
      listeningTotal: Number(listeningStats.total),
      unmasteredCorrectionsCount: Number(unmasteredRow.cnt),
      topMistakeCategories: mistakeCatRows,
      latestWeeklyTest,
      previousWeeklyTest,
      daysSinceLastTest,
      weeklyTestDue,
      dailyActivityHistory: dailyHistoryRows
        .reverse()
        .map((r) => ({ dateKey: r.date_key, minutes: Math.round((Number(r.sec) / 60) * 10) / 10 })),
      weeklyScoreHistory: weeklyHistoryRows.map((r) => ({
        weekNumber: Number(r.week_number),
        overallScore: Number(r.overall_score),
        takenAt: String(r.taken_at),
      })),
    };

    res.json(summary);
  });

  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json(getSettings(getDb()));
  });

  app.put('/api/settings', requireAuth, (req, res) => {
    const db = getDb();
    const current = getSettings(db);
    const body = req.body || {};

    const userName = typeof body.userName === 'string' && body.userName.trim() ? body.userName.trim() : current.userName;
    const englishLevel = ['beginner', 'elementary', 'intermediate'].includes(body.englishLevel)
      ? body.englishLevel
      : current.englishLevel;
    const learningMode = ['beginner', 'professional'].includes(body.learningMode)
      ? body.learningMode
      : current.learningMode;
    const dailyMinutes =
      typeof body.dailyMinutes === 'number' && body.dailyMinutes >= 10 && body.dailyMinutes <= 180
        ? Math.round(body.dailyMinutes)
        : current.dailyMinutes;
    const schedule: DailyScheduleBlock[] = Array.isArray(body.schedule) && body.schedule.length === 5
      ? body.schedule
      : current.schedule;
    const theme = ['light', 'dark'].includes(body.theme) ? body.theme : current.theme;
    const voiceName = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'].includes(body.voiceName)
      ? body.voiceName
      : current.voiceName;
    const speechSpeed = ['slow', 'normal'].includes(body.speechSpeed) ? body.speechSpeed : current.speechSpeed;
    const domainFocus =
      typeof body.domainFocus === 'string' && body.domainFocus.trim() ? body.domainFocus.trim() : current.domainFocus;
    const dailyVocabGoal =
      typeof body.dailyVocabGoal === 'number' && body.dailyVocabGoal >= 1 && body.dailyVocabGoal <= 50
        ? Math.round(body.dailyVocabGoal)
        : current.dailyVocabGoal;

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE user_settings
      SET user_name = ?, english_level = ?, learning_mode = ?, daily_minutes = ?,
          schedule_json = ?, theme = ?, voice_name = ?, speech_speed = ?,
          domain_focus = ?, daily_vocab_goal = ?, updated_at = ?
      WHERE id = 1
    `).run(
      userName,
      englishLevel,
      learningMode,
      dailyMinutes,
      JSON.stringify(schedule),
      theme,
      voiceName,
      speechSpeed,
      domainFocus,
      dailyVocabGoal,
      now
    );

    res.json(getSettings(db));
  });

  // AI Speaking Endpoints
  app.post('/api/speaking/start', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const settings = getSettings(db);
      const requestedTopic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : undefined;
      const withVoice = req.body?.withVoice !== false;
      const recentMistakes = getRecentMistakes(5);

      const opener = await generateConversationOpener({
        settings,
        recentMistakes,
        topic: requestedTopic,
      });

      const now = new Date().toISOString();
      const convRes = db
        .prepare('INSERT INTO conversations (mode, topic, started_at) VALUES (?, ?, ?)')
        .run(settings.learningMode, opener.topic, now);
      const conversationId = Number(convRes.lastInsertRowid);

      const transRes = db
        .prepare(
          'INSERT INTO transcripts (conversation_id, speaker, english_text, bengali_note, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(conversationId, 'teacher', opener.teacherEnglish, opener.teacherBengali, now);

      let audioBase64: string | null = null;
      if (withVoice) {
        try {
          audioBase64 = await generateTeacherSpeech(
            opener.teacherEnglish,
            settings.voiceName,
            settings.speechSpeed
          );
        } catch (ttsErr) {
          console.warn('[TTS fallback]', ttsErr instanceof Error ? ttsErr.message : ttsErr);
        }
      }

      res.json({
        conversation: {
          id: conversationId,
          mode: settings.learningMode,
          topic: opener.topic,
          startedAt: now,
          endedAt: null,
          durationSeconds: 0,
          summaryBn: '',
          feedbackEn: '',
        },
        teacherMessage: {
          id: Number(transRes.lastInsertRowid),
          conversationId,
          speaker: 'teacher',
          englishText: opener.teacherEnglish,
          bengaliNote: opener.teacherBengali,
          audioRecordingId: null,
          createdAt: now,
        },
        audioBase64,
      });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  app.post('/api/speaking/turn', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const settings = getSettings(db);
      const conversationId = Number(req.body?.conversationId);
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : undefined;
      const audioMimeType = typeof req.body?.audioMimeType === 'string' ? req.body.audioMimeType : undefined;
      const durationMs = Number(req.body?.durationMs || 0);
      const userText = typeof req.body?.userText === 'string' ? req.body.userText : undefined;
      const withVoice = req.body?.withVoice !== false;

      if (!conversationId) {
        res.status(400).json({ error: 'conversationId is required.' });
        return;
      }

      const conv = db
        .prepare('SELECT id, topic, mode FROM conversations WHERE id = ?')
        .get(conversationId) as { id: number; topic: string; mode: string } | undefined;
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      const historyRows = db
        .prepare('SELECT speaker, english_text FROM transcripts WHERE conversation_id = ? ORDER BY id ASC')
        .all(conversationId) as Array<{ speaker: 'user' | 'teacher'; english_text: string }>;

      const analysis = await analyzeAndRespondToTurn({
        settings,
        recentMistakes: getRecentMistakes(6),
        conversationHistory: historyRows.map((h) => ({ speaker: h.speaker, text: h.english_text })),
        userText,
        audioBase64,
        audioMimeType,
        topic: conv.topic,
      });

      const now = new Date().toISOString();
      let recordingId: number | null = null;
      if (audioBase64 && audioMimeType) {
        const recRes = db
          .prepare(
            `INSERT INTO voice_recordings (conversation_id, mime_type, duration_ms, audio_base64, transcript, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(conversationId, audioMimeType, durationMs, audioBase64, analysis.transcript, now);
        recordingId = Number(recRes.lastInsertRowid);
      }

      const userTransRes = db
        .prepare(
          `INSERT INTO transcripts (conversation_id, speaker, english_text, bengali_note, audio_recording_id, created_at)
           VALUES (?, 'user', ?, '', ?, ?)`
        )
        .run(conversationId, analysis.transcript, recordingId, now);
      const userTranscriptId = Number(userTransRes.lastInsertRowid);

      const corrRes = db
        .prepare(
          `INSERT INTO corrections (
            conversation_id, transcript_id, original_sentence, correct_sentence,
            has_mistake, mistake_category, bengali_explanation, example_sentence,
            practice_prompt, pronunciation_notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          conversationId,
          userTranscriptId,
          analysis.originalSentence,
          analysis.correctSentence,
          analysis.hasMistake ? 1 : 0,
          analysis.mistakeCategory,
          analysis.bengaliExplanation,
          analysis.exampleSentence,
          analysis.practicePrompt,
          analysis.pronunciationNotes,
          now
        );

      const teacherTransRes = db
        .prepare(
          `INSERT INTO transcripts (conversation_id, speaker, english_text, bengali_note, created_at)
           VALUES (?, 'teacher', ?, ?, ?)`
        )
        .run(conversationId, analysis.teacherReplyEnglish, analysis.teacherReplyBengali, now);

      const addedSec = Math.max(15, Math.round(durationMs / 1000) || 20);
      db.prepare('UPDATE conversations SET duration_seconds = duration_seconds + ?, ended_at = ? WHERE id = ?').run(
        addedSec,
        now,
        conversationId
      );
      db.prepare(
        `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, notes, created_at)
         VALUES (?, 'speaking', ?, 1, ?, ?)`
      ).run(getTodayDateKey(), addedSec, `Speaking turn in ${conv.topic}`, now);

      let teacherAudioBase64: string | null = null;
      if (withVoice) {
        try {
          teacherAudioBase64 = await generateTeacherSpeech(
            analysis.teacherReplyEnglish,
            settings.voiceName,
            settings.speechSpeed
          );
        } catch (ttsErr) {
          console.warn('[TTS fallback]', ttsErr instanceof Error ? ttsErr.message : ttsErr);
        }
      }

      const savedCorrection = db
        .prepare('SELECT * FROM corrections WHERE id = ?')
        .get(Number(corrRes.lastInsertRowid)) as Record<string, unknown>;

      res.json({
        userMessage: {
          id: userTranscriptId,
          conversationId,
          speaker: 'user',
          englishText: analysis.transcript,
          bengaliNote: '',
          audioRecordingId: recordingId,
          correction: mapCorrectionRow(savedCorrection),
          createdAt: now,
        },
        teacherMessage: {
          id: Number(teacherTransRes.lastInsertRowid),
          conversationId,
          speaker: 'teacher',
          englishText: analysis.teacherReplyEnglish,
          bengaliNote: analysis.teacherReplyBengali,
          audioRecordingId: null,
          createdAt: now,
        },
        teacherAudioBase64,
      });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  app.post('/api/speaking/tts', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const settings = getSettings(db);
      const text = String(req.body?.text || '').trim();
      const speed = req.body?.speed === 'slow' || req.body?.speed === 'normal' ? req.body.speed : settings.speechSpeed;
      if (!text) {
        res.status(400).json({ error: 'text is required.' });
        return;
      }
      const audioBase64 = await generateTeacherSpeech(text, settings.voiceName, speed);
      res.json({ audioBase64 });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  app.post('/api/speaking/repeat-check', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const correctionId = Number(req.body?.correctionId);
      const targetSentence = String(req.body?.targetSentence || '').trim();
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : undefined;
      const audioMimeType = typeof req.body?.audioMimeType === 'string' ? req.body.audioMimeType : undefined;
      let spokenText = String(req.body?.spokenText || '').trim();

      if (audioBase64 && audioMimeType) {
        const { transcribeUserAudio } = await import('./server/ai.ts');
        const t = await transcribeUserAudio(audioBase64, audioMimeType);
        if (t) spokenText = t;
      }

      if (!spokenText) {
        res.status(400).json({ error: 'No speech detected for repeat check.' });
        return;
      }

      const normalize = (s: string) =>
        s
          .toLowerCase()
          .replace(/[^a-z0-9\s']/g, '')
          .replace(/\s+/g, ' ')
          .trim();

      const normTarget = normalize(targetSentence);
      const normSpoken = normalize(spokenText);
      const targetWords = normTarget.split(' ').filter(Boolean);
      const spokenWords = new Set(normSpoken.split(' ').filter(Boolean));
      const matched = targetWords.filter((w) => spokenWords.has(w)).length;
      const matchRatio = targetWords.length > 0 ? matched / targetWords.length : 0;
      const passed = matchRatio >= 0.8;

      if (correctionId) {
        db.prepare(
          'UPDATE corrections SET practice_count = practice_count + 1, mastered = CASE WHEN ? = 1 THEN 1 ELSE mastered END WHERE id = ?'
        ).run(passed ? 1 : 0, correctionId);
      }

      db.prepare(
        `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, score, notes, created_at)
         VALUES (?, 'revision', 20, 1, ?, ?, ?)`
      ).run(getTodayDateKey(), Math.round(matchRatio * 100), 'Repeat practice', new Date().toISOString());

      res.json({
        spokenText,
        passed,
        matchPercent: Math.round(matchRatio * 100),
        feedbackBn: passed
          ? 'দারুণ হয়েছে! আপনি সঠিক বাক্যটি সুন্দরভাবে বলেছেন।'
          : 'কাছাকাছি গেছেন! আরেকবার ধীরে ধীরে সঠিক বাক্যটি দেখে বলার চেষ্টা করুন।',
      });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  // Live session audio turn save + mistake analysis (when using Gemini Live WebSocket)
  app.post('/api/speaking/log-live-turn', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const conversationId = Number(req.body?.conversationId);
      const speaker = req.body?.speaker === 'teacher' ? 'teacher' : 'user';
      const englishText = String(req.body?.englishText || '').trim();
      if (!conversationId || !englishText) {
        res.status(400).json({ error: 'conversationId and englishText are required.' });
        return;
      }

      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO transcripts (conversation_id, speaker, english_text, bengali_note, created_at)
           VALUES (?, ?, ?, '', ?)`
        )
        .run(conversationId, speaker, englishText, now);
      const transcriptId = Number(result.lastInsertRowid);

      let correction: CorrectionItem | null = null;
      if (speaker === 'user') {
        db.prepare(
          `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, notes, created_at)
           VALUES (?, 'speaking', 15, 1, 'Live voice turn', ?)`
        ).run(getTodayDateKey(), now);

        try {
          const settings = getSettings(db);
          const conv = db
            .prepare('SELECT topic FROM conversations WHERE id = ?')
            .get(conversationId) as { topic: string } | undefined;
          const historyRows = db
            .prepare('SELECT speaker, english_text FROM transcripts WHERE conversation_id = ? ORDER BY id ASC')
            .all(conversationId) as Array<{ speaker: 'user' | 'teacher'; english_text: string }>;

          const analysis = await analyzeAndRespondToTurn({
            settings,
            recentMistakes: getRecentMistakes(6),
            conversationHistory: historyRows.slice(0, -1).map((h) => ({
              speaker: h.speaker,
              text: h.english_text,
            })),
            userText: englishText,
            topic: conv?.topic || 'Live Voice Session',
          });

          const corrRes = db
            .prepare(
              `INSERT INTO corrections (
                conversation_id, transcript_id, original_sentence, correct_sentence,
                has_mistake, mistake_category, bengali_explanation, example_sentence,
                practice_prompt, pronunciation_notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              conversationId,
              transcriptId,
              analysis.originalSentence,
              analysis.correctSentence,
              analysis.hasMistake ? 1 : 0,
              analysis.mistakeCategory,
              analysis.bengaliExplanation,
              analysis.exampleSentence,
              analysis.practicePrompt,
              analysis.pronunciationNotes,
              now
            );
          const savedCorrection = db
            .prepare('SELECT * FROM corrections WHERE id = ?')
            .get(Number(corrRes.lastInsertRowid)) as Record<string, unknown>;
          correction = mapCorrectionRow(savedCorrection);
        } catch (aiErr) {
          console.warn('[Live turn analysis skipped]', aiErr instanceof Error ? aiErr.message : aiErr);
        }
      }

      res.json({ id: transcriptId, correction });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  // Conversations & History
  app.get('/api/conversations', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM conversations ORDER BY started_at DESC LIMIT 50').all() as Array<
      Record<string, unknown>
    >;
    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        mode: r.mode,
        topic: String(r.topic),
        startedAt: String(r.started_at),
        endedAt: r.ended_at ? String(r.ended_at) : null,
        durationSeconds: Number(r.duration_seconds),
        summaryBn: String(r.summary_bn || ''),
        feedbackEn: String(r.feedback_en || ''),
      }))
    );
  });

  app.get('/api/conversations/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const transcripts = db
      .prepare('SELECT * FROM transcripts WHERE conversation_id = ? ORDER BY id ASC')
      .all(id) as Array<Record<string, unknown>>;
    const corrections = db
      .prepare('SELECT * FROM corrections WHERE conversation_id = ?')
      .all(id) as Array<Record<string, unknown>>;
    const corrByTranscript = new Map<number, CorrectionItem>();
    for (const c of corrections) {
      const mapped = mapCorrectionRow(c);
      if (mapped.transcriptId) corrByTranscript.set(mapped.transcriptId, mapped);
    }

    res.json({
      id: Number(conv.id),
      mode: conv.mode,
      topic: String(conv.topic),
      startedAt: String(conv.started_at),
      endedAt: conv.ended_at ? String(conv.ended_at) : null,
      durationSeconds: Number(conv.duration_seconds),
      summaryBn: String(conv.summary_bn || ''),
      feedbackEn: String(conv.feedback_en || ''),
      transcripts: transcripts.map((t) => ({
        id: Number(t.id),
        conversationId: Number(t.conversation_id),
        speaker: t.speaker,
        englishText: String(t.english_text),
        bengaliNote: String(t.bengali_note || ''),
        audioRecordingId: t.audio_recording_id != null ? Number(t.audio_recording_id) : null,
        correction: corrByTranscript.get(Number(t.id)) || null,
        createdAt: String(t.created_at),
      })),
    });
  });

  app.delete('/api/conversations/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Grammar Center
  app.get('/api/grammar', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db.prepare("SELECT * FROM lessons WHERE category = 'grammar' ORDER BY id ASC").all() as Array<
      Record<string, unknown>
    >;
    const lessons: GrammarLesson[] = rows.map((r) => ({
      id: Number(r.id),
      slug: String(r.slug),
      title: String(r.title),
      bengaliTitle: String(r.bengali_title),
      level: r.level as GrammarLesson['level'],
      mode: r.mode as GrammarLesson['mode'],
      bengaliExplanation: String(r.bengali_explanation),
      examples: JSON.parse(String(r.examples_json)),
      practicePrompt: String(r.practice_prompt),
      quiz: JSON.parse(String(r.exercises_json)),
      completed: Boolean(r.completed),
      score: r.score != null ? Number(r.score) : null,
      completedAt: r.completed_at ? String(r.completed_at) : null,
    }));
    res.json(lessons);
  });

  app.post('/api/grammar/:id/submit', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const id = Number(req.params.id);
      const answers = Array.isArray(req.body?.answers) ? (req.body.answers as number[]) : [];
      const practiceAnswer = typeof req.body?.practiceAnswer === 'string' ? req.body.practiceAnswer.trim() : '';
      const durationSeconds = Math.max(30, Number(req.body?.durationSeconds || 120));

      const row = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!row) {
        res.status(404).json({ error: 'Lesson not found.' });
        return;
      }

      const quiz = JSON.parse(String(row.exercises_json)) as GrammarLesson['quiz'];
      let correctCount = 0;
      const quizResults = quiz.map((q, idx) => {
        const chosen = answers[idx];
        const isRight = chosen === q.correctIndex;
        if (isRight) correctCount += 1;
        return {
          id: q.id,
          chosenIndex: chosen,
          correctIndex: q.correctIndex,
          isCorrect: isRight,
          bengaliExplanation: q.bengaliExplanation,
        };
      });

      const score = quiz.length > 0 ? Math.round((correctCount / quiz.length) * 100) : 100;
      const now = new Date().toISOString();

      let aiPracticeFeedback: {
        isCorrect: boolean;
        correctedSentence: string;
        bengaliFeedback: string;
        encouragementEn: string;
      } | null = null;

      if (practiceAnswer) {
        const settings = getSettings(db);
        aiPracticeFeedback = await evaluateGrammarPractice({
          lessonTitle: String(row.title),
          practicePrompt: String(row.practice_prompt),
          userAnswer: practiceAnswer,
          settings,
        });
      }

      db.prepare('UPDATE lessons SET completed = 1, score = ?, completed_at = ? WHERE id = ?').run(score, now, id);
      db.prepare(
        `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, score, notes, created_at)
         VALUES (?, 'grammar', ?, 1, ?, ?, ?)`
      ).run(getTodayDateKey(), durationSeconds, score, `Grammar: ${String(row.title)}`, now);

      res.json({
        score,
        correctCount,
        totalQuestions: quiz.length,
        quizResults,
        aiPracticeFeedback,
      });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  // Vocabulary Builder
  app.get('/api/vocabulary', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM vocabulary ORDER BY id DESC').all() as Array<Record<string, unknown>>;
    const words: VocabularyWord[] = rows.map((r) => ({
      id: Number(r.id),
      word: String(r.word),
      bengaliMeaning: String(r.bengali_meaning),
      pronunciation: String(r.pronunciation),
      exampleSentence: String(r.example_sentence),
      bengaliExplanation: String(r.bengali_explanation),
      relatedWords: JSON.parse(String(r.related_words_json)),
      category: String(r.category),
      saved: Boolean(r.saved),
      learned: Boolean(r.learned),
      difficult: Boolean(r.difficult),
      timesReviewed: Number(r.times_reviewed),
      lastReviewedAt: r.last_reviewed_at ? String(r.last_reviewed_at) : null,
      createdAt: String(r.created_at),
    }));
    res.json(words);
  });

  app.post('/api/vocabulary/generate', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const settings = getSettings(db);
      const topicHint = typeof req.body?.topicHint === 'string' ? req.body.topicHint.trim() : undefined;
      const existingRows = db.prepare('SELECT word FROM vocabulary').all() as Array<{ word: string }>;
      const existingWords = existingRows.map((r) => r.word);

      const batch = await generateVocabularyBatch({
        mode: settings.learningMode,
        level: settings.englishLevel,
        existingWords,
        topicHint,
      });

      const now = new Date().toISOString();
      const insertStmt = db.prepare(`
        INSERT OR IGNORE INTO vocabulary (
          word, bengali_meaning, pronunciation, example_sentence,
          bengali_explanation, related_words_json, category, saved, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      `);

      let inserted = 0;
      for (const item of batch) {
        const r = insertStmt.run(
          item.word,
          item.bengaliMeaning,
          item.pronunciation,
          item.exampleSentence,
          item.bengaliExplanation,
          JSON.stringify(item.relatedWords || []),
          item.category || settings.learningMode,
          now
        );
        if (Number(r.changes) > 0) inserted += 1;
      }

      res.json({ inserted, generated: batch.length });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  app.patch('/api/vocabulary/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM vocabulary WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Vocabulary word not found.' });
      return;
    }

    const saved = req.body?.saved !== undefined ? (req.body.saved ? 1 : 0) : Number(existing.saved);
    const learned = req.body?.learned !== undefined ? (req.body.learned ? 1 : 0) : Number(existing.learned);
    const difficult = req.body?.difficult !== undefined ? (req.body.difficult ? 1 : 0) : Number(existing.difficult);
    const incrementReview = Boolean(req.body?.reviewed);
    const timesReviewed = Number(existing.times_reviewed) + (incrementReview ? 1 : 0);
    const lastReviewedAt = incrementReview
      ? new Date().toISOString()
      : existing.last_reviewed_at != null
        ? String(existing.last_reviewed_at)
        : null;

    db.prepare(
      'UPDATE vocabulary SET saved = ?, learned = ?, difficult = ?, times_reviewed = ?, last_reviewed_at = ? WHERE id = ?'
    ).run(saved, learned, difficult, timesReviewed, lastReviewedAt, id);

    if (incrementReview) {
      db.prepare(
        `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, notes, created_at)
         VALUES (?, 'vocabulary', 45, 1, ?, ?)`
      ).run(getTodayDateKey(), `Reviewed word: ${String(existing.word)}`, new Date().toISOString());
    }

    res.json({ ok: true });
  });

  app.post('/api/vocabulary/review-session', requireAuth, (req, res) => {
    const db = getDb();
    const score = Math.max(0, Math.min(100, Number(req.body?.score || 0)));
    const itemsCompleted = Math.max(1, Number(req.body?.itemsCompleted || 1));
    const durationSeconds = Math.max(20, Number(req.body?.durationSeconds || 120));
    db.prepare(
      `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, score, notes, created_at)
       VALUES (?, 'vocabulary', ?, ?, ?, 'Vocabulary revision quiz', ?)`
    ).run(getTodayDateKey(), durationSeconds, itemsCompleted, score, new Date().toISOString());
    res.json({ ok: true });
  });

  // Listening Practice
  app.get('/api/listening', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM listening_exercises ORDER BY id DESC').all() as Array<
      Record<string, unknown>
    >;
    const exercises: ListeningExercise[] = rows.map((r) => ({
      id: Number(r.id),
      title: String(r.title),
      mode: r.mode as ListeningExercise['mode'],
      level: r.level as ListeningExercise['level'],
      transcript: String(r.transcript),
      bengaliSummary: String(r.bengali_summary),
      questions: JSON.parse(String(r.questions_json)),
      completed: Boolean(r.completed),
      score: r.score != null ? Number(r.score) : null,
      completedAt: r.completed_at ? String(r.completed_at) : null,
    }));
    res.json(exercises);
  });

  app.post('/api/listening/generate', requireAuth, async (_req, res) => {
    try {
      const db = getDb();
      const settings = getSettings(db);
      const generated = await generateListeningExerciseAI({
        mode: settings.learningMode,
        level: settings.englishLevel,
      });
      const result = db
        .prepare(
          `INSERT INTO listening_exercises (title, mode, level, transcript, bengali_summary, questions_json)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          generated.title,
          settings.learningMode,
          settings.englishLevel,
          generated.transcript,
          generated.bengaliSummary,
          JSON.stringify(generated.questions)
        );
      res.json({ id: Number(result.lastInsertRowid) });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  app.post('/api/listening/:id/submit', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const answers = Array.isArray(req.body?.answers) ? (req.body.answers as number[]) : [];
    const durationSeconds = Math.max(30, Number(req.body?.durationSeconds || 120));

    const row = db.prepare('SELECT * FROM listening_exercises WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Listening exercise not found.' });
      return;
    }
    const questions = JSON.parse(String(row.questions_json)) as ListeningExercise['questions'];
    let correct = 0;
    const results = questions.map((q, idx) => {
      const isRight = answers[idx] === q.correctIndex;
      if (isRight) correct += 1;
      return {
        id: q.id,
        chosenIndex: answers[idx],
        correctIndex: q.correctIndex,
        isCorrect: isRight,
        bengaliExplanation: q.bengaliExplanation,
      };
    });
    const score = questions.length > 0 ? Math.round((correct / questions.length) * 100) : 100;
    const now = new Date().toISOString();
    db.prepare('UPDATE listening_exercises SET completed = 1, score = ?, completed_at = ? WHERE id = ?').run(
      score,
      now,
      id
    );
    db.prepare(
      `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, score, notes, created_at)
       VALUES (?, 'listening', ?, 1, ?, ?, ?)`
    ).run(getTodayDateKey(), durationSeconds, score, `Listening: ${String(row.title)}`, now);

    res.json({ score, correct, total: questions.length, results });
  });

  // Corrections & Revision
  app.get('/api/corrections', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM corrections ORDER BY created_at DESC LIMIT 100').all() as Array<
      Record<string, unknown>
    >;
    res.json(rows.map(mapCorrectionRow));
  });

  app.patch('/api/corrections/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const mastered = req.body?.mastered ? 1 : 0;
    db.prepare('UPDATE corrections SET mastered = ? WHERE id = ?').run(mastered, id);
    res.json({ ok: true });
  });

  // Voice Recordings (History, Playback, Delete)
  app.get('/api/recordings', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        'SELECT id, conversation_id, mime_type, duration_ms, transcript, created_at FROM voice_recordings ORDER BY created_at DESC LIMIT 100'
      )
      .all() as Array<Record<string, unknown>>;
    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        conversationId: r.conversation_id != null ? Number(r.conversation_id) : null,
        mimeType: String(r.mime_type),
        durationMs: Number(r.duration_ms),
        transcript: String(r.transcript || ''),
        createdAt: String(r.created_at),
      }))
    );
  });

  app.get('/api/recordings/:id/audio', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const row = db
      .prepare('SELECT audio_base64, mime_type FROM voice_recordings WHERE id = ?')
      .get(id) as { audio_base64: string; mime_type: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Recording not found.' });
      return;
    }
    res.json({ audioBase64: row.audio_base64, mimeType: row.mime_type });
  });

  app.delete('/api/recordings/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    db.prepare('DELETE FROM voice_recordings WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Weekly Test
  app.get('/api/tests/prepare', requireAuth, (_req, res) => {
    const db = getDb();
    const settings = getSettings(db);
    const lastWeekRow = db
      .prepare('SELECT COALESCE(MAX(week_number), 0) as w FROM weekly_tests')
      .get() as { w: number };
    const nextWeekNumber = Number(lastWeekRow.w) + 1;

    const lessonRows = db.prepare("SELECT title, exercises_json FROM lessons WHERE category = 'grammar'").all() as Array<{
      title: string;
      exercises_json: string;
    }>;
    const grammarPool: Array<{ id: string; topic: string; question: string; options: string[]; correctIndex: number }> = [];
    for (const l of lessonRows) {
      const qs = JSON.parse(l.exercises_json) as GrammarLesson['quiz'];
      for (const q of qs) {
        grammarPool.push({
          id: q.id,
          topic: l.title,
          question: q.question,
          options: q.options,
          correctIndex: q.correctIndex,
        });
      }
    }
    const grammarQuestions = grammarPool.slice(0, 5).map(({ correctIndex: _c, ...rest }) => rest);

    const vocabRows = db
      .prepare('SELECT id, word, bengali_meaning, example_sentence FROM vocabulary ORDER BY times_reviewed ASC, id ASC LIMIT 8')
      .all() as Array<{ id: number; word: string; bengali_meaning: string; example_sentence: string }>;
    const vocabQuestions = vocabRows.slice(0, 4).map((v, idx) => {
      const distractors = vocabRows
        .filter((other) => other.id !== v.id)
        .slice(0, 3)
        .map((d) => d.bengali_meaning);
      const options = [v.bengali_meaning, ...distractors];
      // Deterministic rotation based on idx
      const shift = idx % options.length;
      const rotated = [...options.slice(shift), ...options.slice(0, shift)];
      return {
        id: `vq-${v.id}`,
        word: v.word,
        exampleSentence: v.example_sentence,
        options: rotated,
      };
    });

    const listeningRow = db
      .prepare('SELECT id, title, transcript, questions_json FROM listening_exercises ORDER BY completed ASC, id DESC LIMIT 1')
      .get() as { id: number; title: string; transcript: string; questions_json: string } | undefined;

    const listeningQuestions = listeningRow
      ? (JSON.parse(listeningRow.questions_json) as ListeningExercise['questions']).map(
          ({ correctIndex: _c, bengaliExplanation: _b, ...rest }) => rest
        )
      : [];

    const speakingPrompt =
      settings.learningMode === 'professional'
        ? 'Speak for 20–40 seconds: Greet a new international photography client, tell them you can retouch their product photos naturally, and ask when they need the final files.'
        : 'Speak for 20–40 seconds: Introduce yourself, describe your daily routine, and say why you are learning English.';

    const sentencePrompt =
      settings.learningMode === 'professional'
        ? 'Write 2 polite English sentences replying to a client who asked: "Can you remove the wrinkles and deliver 20 photos by Friday?"'
        : 'Write 2 clear English sentences about what you did yesterday and what you plan to do tomorrow.';

    res.json({
      weekNumber: nextWeekNumber,
      grammarQuestions,
      vocabQuestions,
      listeningExercise: listeningRow
        ? { id: listeningRow.id, title: listeningRow.title, transcript: listeningRow.transcript, questions: listeningQuestions }
        : null,
      speakingPrompt,
      sentencePrompt,
    });
  });

  app.post('/api/tests/submit', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const settings = getSettings(db);
      const body = req.body || {};
      const weekNumber = Number(body.weekNumber || 1);
      const grammarAnswers = (body.grammarAnswers || {}) as Record<string, number>;
      const vocabAnswers = (body.vocabAnswers || {}) as Record<string, string>;
      const listeningExerciseId = body.listeningExerciseId ? Number(body.listeningExerciseId) : null;
      const listeningAnswers = (body.listeningAnswers || {}) as Record<string, number>;
      const speakingPrompt = String(body.speakingPrompt || '');
      const speakingTranscript = String(body.speakingTranscript || '');
      const speakingAudioBase64 = typeof body.speakingAudioBase64 === 'string' ? body.speakingAudioBase64 : undefined;
      const speakingAudioMimeType =
        typeof body.speakingAudioMimeType === 'string' ? body.speakingAudioMimeType : undefined;
      const sentencePrompt = String(body.sentencePrompt || '');
      const sentenceAnswer = String(body.sentenceAnswer || '');

      // 1. Score Grammar deterministically from DB answer keys
      const lessonRows = db.prepare("SELECT exercises_json FROM lessons WHERE category = 'grammar'").all() as Array<{
        exercises_json: string;
      }>;
      const allGrammarQs: GrammarLesson['quiz'] = [];
      for (const l of lessonRows) {
        allGrammarQs.push(...(JSON.parse(l.exercises_json) as GrammarLesson['quiz']));
      }
      const selectedGrammar = allGrammarQs.slice(0, 5);
      let gCorrect = 0;
      for (const q of selectedGrammar) {
        if (grammarAnswers[q.id] === q.correctIndex) gCorrect += 1;
      }
      const grammarScore = selectedGrammar.length > 0 ? Math.round((gCorrect / selectedGrammar.length) * 100) : 0;

      // 2. Score Vocabulary deterministically
      const vocabRows = db
        .prepare('SELECT id, bengali_meaning FROM vocabulary ORDER BY times_reviewed ASC, id ASC LIMIT 4')
        .all() as Array<{ id: number; bengali_meaning: string }>;
      let vCorrect = 0;
      for (const v of vocabRows) {
        if (vocabAnswers[`vq-${v.id}`] === v.bengali_meaning) vCorrect += 1;
      }
      const vocabularyScore = vocabRows.length > 0 ? Math.round((vCorrect / vocabRows.length) * 100) : 0;

      // 3. Score Listening deterministically
      let listeningScore = 0;
      if (listeningExerciseId) {
        const lRow = db
          .prepare('SELECT questions_json FROM listening_exercises WHERE id = ?')
          .get(listeningExerciseId) as { questions_json: string } | undefined;
        if (lRow) {
          const lQs = JSON.parse(lRow.questions_json) as ListeningExercise['questions'];
          let lCorrect = 0;
          for (const q of lQs) {
            if (listeningAnswers[q.id] === q.correctIndex) lCorrect += 1;
          }
          listeningScore = lQs.length > 0 ? Math.round((lCorrect / lQs.length) * 100) : 0;
        }
      }

      // 4. Evaluate Speaking, Pronunciation, and Sentence Formation via Gemini
      const recentMistakes = getRecentMistakes(6).map(
        (m) => `"${m.originalSentence}" -> "${m.correctSentence}" (${m.mistakeCategory})`
      );

      const aiEval = await evaluateWeeklyTestAI({
        settings,
        speakingPrompt,
        speakingTranscript,
        speakingAudioBase64,
        speakingAudioMimeType,
        sentencePrompt,
        sentenceAnswer,
        grammarScore,
        vocabularyScore,
        listeningScore,
        recentMistakes,
      });

      const hasAudio = Boolean(speakingAudioBase64 && speakingAudioMimeType);
      const overallScore = hasAudio
        ? Math.round(
            (aiEval.speakingScore +
              grammarScore +
              vocabularyScore +
              listeningScore +
              aiEval.sentenceScore +
              aiEval.pronunciationScore) /
              6
          )
        : Math.round(
            (aiEval.speakingScore + grammarScore + vocabularyScore + listeningScore + aiEval.sentenceScore) / 5
          );

      const now = new Date().toISOString();
      const evalObj = {
        strengths: aiEval.strengths,
        weakAreas: aiEval.weakAreas,
        repeatedMistakes: aiEval.repeatedMistakes,
        recommendationsBn: aiEval.recommendationsBn,
        detailedFeedbackEn: aiEval.detailedFeedbackEn,
        nextWeekPlan: aiEval.nextWeekPlan,
      };

      const prevTest = db
        .prepare('SELECT overall_score FROM weekly_tests ORDER BY taken_at DESC LIMIT 1')
        .get() as { overall_score: number } | undefined;
      const previousScore = prevTest ? Number(prevTest.overall_score) : null;
      const improvementDelta = previousScore !== null ? overallScore - previousScore : null;

      const testRes = db
        .prepare(
          `INSERT INTO weekly_tests (
            week_number, taken_at, overall_score, speaking_score, grammar_score,
            vocabulary_score, listening_score, sentence_score, pronunciation_score,
            answers_json, evaluation_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          weekNumber,
          now,
          overallScore,
          aiEval.speakingScore,
          grammarScore,
          vocabularyScore,
          listeningScore,
          aiEval.sentenceScore,
          aiEval.pronunciationScore,
          JSON.stringify({
            grammarAnswers,
            vocabAnswers,
            listeningAnswers,
            speakingTranscript: aiEval.speakingTranscript,
            sentenceAnswer,
          }),
          JSON.stringify(evalObj)
        );
      const weeklyTestId = Number(testRes.lastInsertRowid);

      db.prepare(
        `INSERT INTO progress_reports (
          weekly_test_id, week_number, overall_score, previous_score, improvement_delta,
          repeated_mistakes_json, weak_areas_json, strong_areas_json,
          recommendations_bn, next_week_plan_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        weeklyTestId,
        weekNumber,
        overallScore,
        previousScore,
        improvementDelta,
        JSON.stringify(aiEval.repeatedMistakes),
        JSON.stringify(aiEval.weakAreas),
        JSON.stringify(aiEval.strengths),
        aiEval.recommendationsBn,
        JSON.stringify(aiEval.nextWeekPlan),
        now
      );

      db.prepare(
        `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, score, notes, created_at)
         VALUES (?, 'weekly_test', 300, 1, ?, ?, ?)`
      ).run(getTodayDateKey(), overallScore, `Weekly Test #${weekNumber}`, now);

      res.json({
        test: {
          id: weeklyTestId,
          weekNumber,
          takenAt: now,
          overallScore,
          speakingScore: aiEval.speakingScore,
          grammarScore,
          vocabularyScore,
          listeningScore,
          sentenceScore: aiEval.sentenceScore,
          pronunciationScore: aiEval.pronunciationScore,
          evaluation: evalObj,
        },
        improvementDelta,
      });
    } catch (err) {
      sendAiError(res, err);
    }
  });

  app.get('/api/tests/history', requireAuth, (_req, res) => {
    const db = getDb();
    const testRows = db.prepare('SELECT * FROM weekly_tests ORDER BY taken_at DESC').all() as Array<
      Record<string, unknown>
    >;
    const reportRows = db.prepare('SELECT * FROM progress_reports ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    const reports: ProgressReport[] = reportRows.map((r) => ({
      id: Number(r.id),
      weeklyTestId: Number(r.weekly_test_id),
      weekNumber: Number(r.week_number),
      overallScore: Number(r.overall_score),
      previousScore: r.previous_score != null ? Number(r.previous_score) : null,
      improvementDelta: r.improvement_delta != null ? Number(r.improvement_delta) : null,
      repeatedMistakes: JSON.parse(String(r.repeated_mistakes_json)),
      weakAreas: JSON.parse(String(r.weak_areas_json)),
      strongAreas: JSON.parse(String(r.strong_areas_json)),
      recommendationsBn: String(r.recommendations_bn),
      nextWeekPlan: JSON.parse(String(r.next_week_plan_json)),
      createdAt: String(r.created_at),
    }));

    res.json({
      tests: testRows.map(mapWeeklyTestRow),
      reports,
    });
  });

  app.post('/api/practice/log', requireAuth, (req, res) => {
    const db = getDb();
    const activityType = ['speaking', 'grammar', 'vocabulary', 'listening', 'revision', 'weekly_test'].includes(
      req.body?.activityType
    )
      ? req.body.activityType
      : 'revision';
    const durationSeconds = Math.max(5, Math.min(7200, Number(req.body?.durationSeconds || 60)));
    const itemsCompleted = Math.max(0, Number(req.body?.itemsCompleted || 1));
    const score = req.body?.score != null ? Number(req.body.score) : null;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 240) : '';

    db.prepare(
      `INSERT INTO practice_sessions (date_key, activity_type, duration_seconds, items_completed, score, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(getTodayDateKey(), activityType, durationSeconds, itemsCompleted, score, notes, new Date().toISOString());
    res.json({ ok: true });
  });

  // Backup Export & Restore
  app.get('/api/backup/export', requireAuth, (_req, res) => {
    const db = getDb();
    const settings = getSettings(db);
    const data = {
      exportedAt: new Date().toISOString(),
      version: 1,
      settings,
      lessons: db.prepare('SELECT * FROM lessons').all(),
      listeningExercises: db.prepare('SELECT * FROM listening_exercises').all(),
      vocabulary: db.prepare('SELECT * FROM vocabulary').all(),
      conversations: db.prepare('SELECT * FROM conversations').all(),
      voiceRecordings: db.prepare('SELECT * FROM voice_recordings').all(),
      transcripts: db.prepare('SELECT * FROM transcripts').all(),
      corrections: db.prepare('SELECT * FROM corrections').all(),
      practiceSessions: db.prepare('SELECT * FROM practice_sessions').all(),
      weeklyTests: db.prepare('SELECT * FROM weekly_tests').all(),
      progressReports: db.prepare('SELECT * FROM progress_reports').all(),
    };
    res.json(data);
  });

  app.post('/api/backup/restore', requireAuth, (req, res) => {
    const db = getDb();
    const payload = req.body;
    if (!payload || typeof payload !== 'object' || payload.version !== 1) {
      res.status(400).json({ error: 'Invalid backup file format.' });
      return;
    }

    try {
      createDatabaseBackup();
    } catch (err) {
      console.error('[Database backup] Could not create pre-restore snapshot:', err);
      res.status(500).json({ error: 'A safety backup could not be created, so restore was not started.' });
      return;
    }

    try {
      db.exec('BEGIN IMMEDIATE;');

      if (payload.settings) {
        const s = payload.settings as Partial<UserSettings>;
        db.prepare(
          `UPDATE user_settings
           SET user_name = ?, english_level = ?, learning_mode = ?, daily_minutes = ?,
               schedule_json = ?, theme = ?, voice_name = ?, speech_speed = ?,
               domain_focus = ?, daily_vocab_goal = ?, updated_at = ?
           WHERE id = 1`
        ).run(
          String(s.userName || 'Learner'),
          String(s.englishLevel || 'beginner'),
          String(s.learningMode || 'beginner'),
          Number(s.dailyMinutes || 30),
          JSON.stringify(s.schedule || []),
          String(s.theme || 'light'),
          String(s.voiceName || 'Kore'),
          String(s.speechSpeed || 'slow'),
          String(s.domainFocus || ''),
          Number(s.dailyVocabGoal || 5),
          new Date().toISOString()
        );
      }

      const restoreTables: Array<{ key: string; table: string; columns: string[] }> = [
        {
          key: 'lessons',
          table: 'lessons',
          columns: [
            'id', 'category', 'slug', 'title', 'bengali_title', 'level', 'mode',
            'bengali_explanation', 'examples_json', 'practice_prompt', 'exercises_json',
            'completed', 'score', 'completed_at',
          ],
        },
        {
          key: 'listeningExercises',
          table: 'listening_exercises',
          columns: [
            'id', 'title', 'mode', 'level', 'transcript', 'bengali_summary',
            'questions_json', 'completed', 'score', 'completed_at',
          ],
        },
        {
          key: 'vocabulary',
          table: 'vocabulary',
          columns: [
            'id', 'word', 'bengali_meaning', 'pronunciation', 'example_sentence',
            'bengali_explanation', 'related_words_json', 'category', 'saved', 'learned',
            'difficult', 'times_reviewed', 'last_reviewed_at', 'created_at',
          ],
        },
        {
          key: 'conversations',
          table: 'conversations',
          columns: [
            'id', 'mode', 'topic', 'started_at', 'ended_at', 'duration_seconds',
            'summary_bn', 'feedback_en',
          ],
        },
        {
          key: 'voiceRecordings',
          table: 'voice_recordings',
          columns: [
            'id', 'conversation_id', 'mime_type', 'duration_ms', 'audio_base64',
            'transcript', 'created_at',
          ],
        },
        {
          key: 'transcripts',
          table: 'transcripts',
          columns: [
            'id', 'conversation_id', 'speaker', 'english_text', 'bengali_note',
            'audio_recording_id', 'created_at',
          ],
        },
        {
          key: 'corrections',
          table: 'corrections',
          columns: [
            'id', 'conversation_id', 'transcript_id', 'original_sentence',
            'correct_sentence', 'has_mistake', 'mistake_category', 'bengali_explanation',
            'example_sentence', 'practice_prompt', 'pronunciation_notes', 'mastered',
            'practice_count', 'created_at',
          ],
        },
        {
          key: 'practiceSessions',
          table: 'practice_sessions',
          columns: [
            'id', 'date_key', 'activity_type', 'duration_seconds', 'items_completed',
            'score', 'notes', 'created_at',
          ],
        },
        {
          key: 'weeklyTests',
          table: 'weekly_tests',
          columns: [
            'id', 'week_number', 'taken_at', 'overall_score', 'speaking_score',
            'grammar_score', 'vocabulary_score', 'listening_score', 'sentence_score',
            'pronunciation_score', 'answers_json', 'evaluation_json',
          ],
        },
        {
          key: 'progressReports',
          table: 'progress_reports',
          columns: [
            'id', 'weekly_test_id', 'week_number', 'overall_score', 'previous_score',
            'improvement_delta', 'repeated_mistakes_json', 'weak_areas_json',
            'strong_areas_json', 'recommendations_bn', 'next_week_plan_json', 'created_at',
          ],
        },
      ];

      for (const item of restoreTables) {
        const rows: unknown = payload[item.key];
        if (!Array.isArray(rows) || rows.length === 0) continue;

        const placeholders = item.columns.map(() => '?').join(', ');
        const statement = db.prepare(
          `INSERT OR IGNORE INTO ${item.table} (${item.columns.join(', ')}) VALUES (${placeholders})`
        );
        for (const value of rows) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
          const row = value as Record<string, unknown>;
          const parameters = item.columns.map((column) => {
            const field = row[column];
            if (typeof field === 'boolean') return field ? 1 : 0;
            if (
              field === null ||
              typeof field === 'string' ||
              typeof field === 'number' ||
              typeof field === 'bigint'
            ) {
              return field;
            }
            return null;
          });
          statement.run(...parameters);
        }
      }

      const restoreProgress = (rows: unknown, table: string) => {
        if (!Array.isArray(rows)) return;
        const statement = db.prepare(
          `UPDATE ${table}
           SET completed = ?, score = ?, completed_at = ?
           WHERE id = ? AND completed = 0`
        );
        for (const value of rows) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
          const row = value as Record<string, unknown>;
          if (row.id == null || 'category' in row || 'title' in row) continue;
          const score = typeof row.score === 'number' ? row.score : null;
          const completedAt = typeof row.completed_at === 'string' ? row.completed_at : null;
          statement.run(
            row.completed ? 1 : 0,
            score,
            completedAt,
            Number(row.id)
          );
        }
      };
      restoreProgress(payload.lessons, 'lessons');
      restoreProgress(payload.listeningProgress, 'listening_exercises');

      db.exec('COMMIT;');
      res.json({ ok: true });
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch (rollbackErr) {
        console.error('[Backup restore] Rollback failed:', rollbackErr);
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed.' });
    }
  });

  // Setup HTTP server + Vite / Static + WebSocket for Gemini Live Voice
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/ws/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let authenticated = false;
    let liveSession: Awaited<ReturnType<ReturnType<typeof getAiClient>['live']['connect']>> | null = null;
    let conversationId: number | null = null;

    clientWs.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          audio?: string;
          topic?: string;
        };

        if (!authenticated) {
          if (msg.type !== 'auth' || !verifySessionToken(msg.token)) {
            clientWs.send(JSON.stringify({ type: 'error', message: 'Unauthorized WebSocket session.' }));
            clientWs.close();
            return;
          }
          authenticated = true;

          const db = getDb();
          const settings = getSettings(db);
          const ai = getAiClient();
          const now = new Date().toISOString();
          const convRes = db
            .prepare('INSERT INTO conversations (mode, topic, started_at) VALUES (?, ?, ?)')
            .run(settings.learningMode, msg.topic || 'Live Voice Session', now);
          conversationId = Number(convRes.lastInsertRowid);

          liveSession = await ai.live.connect({
            model: 'gemini-3.8-live',
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: settings.voiceName || 'Kore' },
                },
              },
              systemInstruction: buildTeacherSystemInstruction(settings, getRecentMistakes(5)),
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  clientWs.send(
                    JSON.stringify({ type: 'inputTranscript', text: content.inputTranscription.text })
                  );
                }
                if (content?.outputTranscription?.text) {
                  clientWs.send(
                    JSON.stringify({ type: 'outputTranscript', text: content.outputTranscription.text })
                  );
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    clientWs.send(JSON.stringify({ type: 'audio', data: part.inlineData.data }));
                  }
                }
                if (content?.interrupted) {
                  clientWs.send(JSON.stringify({ type: 'interrupted' }));
                }
                if (content?.turnComplete) {
                  clientWs.send(JSON.stringify({ type: 'turnComplete' }));
                }
              },
              onerror: (err) => {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    message: err instanceof Error ? err.message : 'Gemini Live connection error.',
                  })
                );
              },
            },
          });

          clientWs.send(JSON.stringify({ type: 'ready', conversationId }));
          return;
        }

        if (msg.type === 'audio' && msg.audio && liveSession) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        }
      } catch (err) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            message: err instanceof Error ? err.message : 'Live session error.',
          })
        );
      }
    });

    clientWs.on('close', () => {
      try {
        liveSession?.close();
      } catch {
        // Ignore close errors
      }
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KothaCoach server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
