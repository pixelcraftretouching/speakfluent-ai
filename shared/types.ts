export type LearningMode = 'beginner' | 'professional';
export type EnglishLevel = 'beginner' | 'elementary' | 'intermediate';
export type ThemeMode = 'light' | 'dark';
export type VoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';
export type SpeechSpeed = 'slow' | 'normal';

export type NavSection =
  | 'home'
  | 'speaking'
  | 'grammar'
  | 'vocabulary'
  | 'listening'
  | 'test'
  | 'progress'
  | 'history'
  | 'settings';

export type MistakeCategory =
  | 'grammar'
  | 'tense'
  | 'pronunciation'
  | 'vocabulary'
  | 'structure'
  | 'word_usage'
  | 'fluency'
  | 'none';

export interface DailyScheduleBlock {
  id: 'speaking' | 'grammar' | 'vocabulary' | 'listening' | 'revision';
  label: string;
  bengaliLabel: string;
  minutes: number;
}

export interface UserSettings {
  id: number;
  userName: string;
  englishLevel: EnglishLevel;
  learningMode: LearningMode;
  dailyMinutes: number;
  schedule: DailyScheduleBlock[];
  theme: ThemeMode;
  voiceName: VoiceName;
  speechSpeed: SpeechSpeed;
  domainFocus: string;
  dailyVocabGoal: number;
  updatedAt: string;
}

export interface GrammarExample {
  english: string;
  bengali: string;
  highlight?: string;
}

export interface GrammarQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  bengaliExplanation: string;
}

export interface GrammarLesson {
  id: number;
  slug: string;
  title: string;
  bengaliTitle: string;
  level: EnglishLevel;
  mode: LearningMode;
  bengaliExplanation: string;
  examples: GrammarExample[];
  practicePrompt: string;
  quiz: GrammarQuizQuestion[];
  completed: boolean;
  score: number | null;
  completedAt: string | null;
}

export interface VocabularyWord {
  id: number;
  word: string;
  bengaliMeaning: string;
  pronunciation: string;
  exampleSentence: string;
  bengaliExplanation: string;
  relatedWords: string[];
  category: string;
  saved: boolean;
  learned: boolean;
  difficult: boolean;
  timesReviewed: number;
  lastReviewedAt: string | null;
  createdAt: string;
}

export interface ListeningQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  bengaliExplanation: string;
}

export interface ListeningExercise {
  id: number;
  title: string;
  mode: LearningMode;
  level: EnglishLevel;
  transcript: string;
  bengaliSummary: string;
  questions: ListeningQuestion[];
  completed: boolean;
  score: number | null;
  completedAt: string | null;
}

export interface CorrectionItem {
  id: number;
  conversationId: number | null;
  transcriptId: number | null;
  originalSentence: string;
  correctSentence: string;
  hasMistake: boolean;
  mistakeCategory: MistakeCategory;
  bengaliExplanation: string;
  exampleSentence: string;
  practicePrompt: string;
  pronunciationNotes: string;
  mastered: boolean;
  practiceCount: number;
  createdAt: string;
}

export interface TranscriptEntry {
  id: number;
  conversationId: number;
  speaker: 'user' | 'teacher';
  englishText: string;
  bengaliNote: string;
  audioRecordingId: number | null;
  correction?: CorrectionItem | null;
  createdAt: string;
}

export interface ConversationSession {
  id: number;
  mode: LearningMode;
  topic: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  summaryBn: string;
  feedbackEn: string;
  transcripts?: TranscriptEntry[];
}

export interface VoiceRecordingItem {
  id: number;
  conversationId: number | null;
  mimeType: string;
  durationMs: number;
  audioBase64?: string;
  transcript: string;
  createdAt: string;
}

export interface PracticeSessionRecord {
  id: number;
  dateKey: string;
  activityType: 'speaking' | 'grammar' | 'vocabulary' | 'listening' | 'revision' | 'weekly_test';
  durationSeconds: number;
  itemsCompleted: number;
  score: number | null;
  notes: string;
  createdAt: string;
}

export interface WeeklyTestResult {
  id: number;
  weekNumber: number;
  takenAt: string;
  overallScore: number;
  speakingScore: number;
  grammarScore: number;
  vocabularyScore: number;
  listeningScore: number;
  sentenceScore: number;
  pronunciationScore: number;
  evaluation: {
    strengths: string[];
    weakAreas: string[];
    repeatedMistakes: string[];
    recommendationsBn: string;
    detailedFeedbackEn: string;
    nextWeekPlan: string[];
  };
}

export interface ProgressReport {
  id: number;
  weeklyTestId: number;
  weekNumber: number;
  overallScore: number;
  previousScore: number | null;
  improvementDelta: number | null;
  repeatedMistakes: string[];
  weakAreas: string[];
  strongAreas: string[];
  recommendationsBn: string;
  nextWeekPlan: string[];
  createdAt: string;
}

export interface DashboardSummary {
  settings: UserSettings;
  todayDateKey: string;
  todayMinutesByActivity: Record<string, number>;
  todayTotalMinutes: number;
  totalLearningMinutes: number;
  totalSpeakingMinutes: number;
  streakDays: number;
  vocabTotal: number;
  vocabLearned: number;
  vocabSaved: number;
  vocabDifficult: number;
  grammarCompleted: number;
  grammarTotal: number;
  grammarAvgScore: number | null;
  listeningCompleted: number;
  listeningTotal: number;
  unmasteredCorrectionsCount: number;
  topMistakeCategories: Array<{ category: string; count: number }>;
  latestWeeklyTest: WeeklyTestResult | null;
  previousWeeklyTest: WeeklyTestResult | null;
  daysSinceLastTest: number | null;
  weeklyTestDue: boolean;
  dailyActivityHistory: Array<{ dateKey: string; minutes: number }>;
  weeklyScoreHistory: Array<{ weekNumber: number; overallScore: number; takenAt: string }>;
}
