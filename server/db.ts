import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  DailyScheduleBlock,
  GrammarLesson,
  ListeningExercise,
  UserSettings,
  VocabularyWord,
} from '../shared/types.ts';

const DATA_DIR = path.resolve(process.env.KOTHACOACH_DATA_DIR || path.join(process.cwd(), 'data'));
const DB_PATH = path.join(DATA_DIR, 'kothacoach.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BACKUP_RETENTION_COUNT = 14;

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const existingDatabase = fs.existsSync(DB_PATH);
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  if (existingDatabase) {
    writeDatabaseSnapshot(db);
  }
  runMigrations(db);
  seedInitialData(db);
  dbInstance = db;
  return db;
}

function writeDatabaseSnapshot(db: DatabaseSync): string {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(BACKUP_DIR, `kothacoach-${timestamp}.db`);
  const escapedPath = backupPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escapedPath}'`);
  return backupPath;
}

export function createDatabaseBackup(): string {
  const backupPath = writeDatabaseSnapshot(getDb());

  const backups = fs
    .readdirSync(BACKUP_DIR)
    .filter((name) => /^kothacoach-\d{4}-\d{2}-\d{2}T.*\.db$/.test(name))
    .sort()
    .reverse();

  for (const obsolete of backups.slice(BACKUP_RETENTION_COUNT)) {
    fs.unlinkSync(path.join(BACKUP_DIR, obsolete));
  }

  return backupPath;
}

const DEFAULT_SCHEDULE: DailyScheduleBlock[] = [
  { id: 'speaking', label: 'AI Speaking Practice', bengaliLabel: 'AI-এর সাথে ইংরেজি বলা', minutes: 10 },
  { id: 'grammar', label: 'Grammar Learning', bengaliLabel: 'গ্রামার শেখা', minutes: 5 },
  { id: 'vocabulary', label: 'Vocabulary Building', bengaliLabel: 'শব্দভাণ্ডার বাড়ানো', minutes: 5 },
  { id: 'listening', label: 'Listening Practice', bengaliLabel: 'শুনে বোঝার অভ্যাস', minutes: 5 },
  { id: 'revision', label: 'Revision of Mistakes', bengaliLabel: 'আগের ভুলগুলো ঝালাই', minutes: 5 },
];

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      user_name TEXT NOT NULL DEFAULT 'Learner',
      english_level TEXT NOT NULL DEFAULT 'beginner',
      learning_mode TEXT NOT NULL DEFAULT 'beginner',
      daily_minutes INTEGER NOT NULL DEFAULT 30,
      schedule_json TEXT NOT NULL,
      theme TEXT NOT NULL DEFAULT 'light',
      voice_name TEXT NOT NULL DEFAULT 'Kore',
      speech_speed TEXT NOT NULL DEFAULT 'slow',
      domain_focus TEXT NOT NULL DEFAULT 'Image retouching, photography, e-commerce, and international clients',
      daily_vocab_goal INTEGER NOT NULL DEFAULT 5,
      passcode_hash TEXT DEFAULT NULL,
      passcode_salt TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      bengali_title TEXT NOT NULL,
      level TEXT NOT NULL,
      mode TEXT NOT NULL,
      bengali_explanation TEXT NOT NULL,
      examples_json TEXT NOT NULL,
      practice_prompt TEXT NOT NULL,
      exercises_json TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      score REAL DEFAULT NULL,
      completed_at TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS listening_exercises (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      mode TEXT NOT NULL,
      level TEXT NOT NULL,
      transcript TEXT NOT NULL,
      bengali_summary TEXT NOT NULL,
      questions_json TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      score REAL DEFAULT NULL,
      completed_at TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mode TEXT NOT NULL,
      topic TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT DEFAULT NULL,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      summary_bn TEXT NOT NULL DEFAULT '',
      feedback_en TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS voice_recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER DEFAULT NULL,
      mime_type TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      audio_base64 TEXT NOT NULL,
      transcript TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS transcripts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      speaker TEXT NOT NULL,
      english_text TEXT NOT NULL,
      bengali_note TEXT NOT NULL DEFAULT '',
      audio_recording_id INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (audio_recording_id) REFERENCES voice_recordings(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS corrections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER DEFAULT NULL,
      transcript_id INTEGER DEFAULT NULL,
      original_sentence TEXT NOT NULL,
      correct_sentence TEXT NOT NULL,
      has_mistake INTEGER NOT NULL DEFAULT 1,
      mistake_category TEXT NOT NULL DEFAULT 'grammar',
      bengali_explanation TEXT NOT NULL,
      example_sentence TEXT NOT NULL,
      practice_prompt TEXT NOT NULL,
      pronunciation_notes TEXT NOT NULL DEFAULT '',
      mastered INTEGER NOT NULL DEFAULT 0,
      practice_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE SET NULL,
      FOREIGN KEY (transcript_id) REFERENCES transcripts(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS vocabulary (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word TEXT NOT NULL UNIQUE,
      bengali_meaning TEXT NOT NULL,
      pronunciation TEXT NOT NULL,
      example_sentence TEXT NOT NULL,
      bengali_explanation TEXT NOT NULL,
      related_words_json TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'beginner',
      saved INTEGER NOT NULL DEFAULT 0,
      learned INTEGER NOT NULL DEFAULT 0,
      difficult INTEGER NOT NULL DEFAULT 0,
      times_reviewed INTEGER NOT NULL DEFAULT 0,
      last_reviewed_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS practice_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date_key TEXT NOT NULL,
      activity_type TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      items_completed INTEGER NOT NULL DEFAULT 0,
      score REAL DEFAULT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS weekly_tests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_number INTEGER NOT NULL,
      taken_at TEXT NOT NULL,
      overall_score REAL NOT NULL,
      speaking_score REAL NOT NULL,
      grammar_score REAL NOT NULL,
      vocabulary_score REAL NOT NULL,
      listening_score REAL NOT NULL,
      sentence_score REAL NOT NULL,
      pronunciation_score REAL NOT NULL,
      answers_json TEXT NOT NULL,
      evaluation_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS progress_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      weekly_test_id INTEGER NOT NULL,
      week_number INTEGER NOT NULL,
      overall_score REAL NOT NULL,
      previous_score REAL DEFAULT NULL,
      improvement_delta REAL DEFAULT NULL,
      repeated_mistakes_json TEXT NOT NULL,
      weak_areas_json TEXT NOT NULL,
      strong_areas_json TEXT NOT NULL,
      recommendations_bn TEXT NOT NULL,
      next_week_plan_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (weekly_test_id) REFERENCES weekly_tests(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS email_login_tokens (
      token_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_login_tokens_email_created
      ON email_login_tokens(email, created_at);
  `);

  const now = new Date().toISOString();
  db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (1, ?)').run(now);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (2, ?)').run(now);
}

function seedInitialData(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // 1. Default UserSettings row (id = 1)
  const existingSettings = db.prepare('SELECT id FROM user_settings WHERE id = 1').get();
  if (!existingSettings) {
    db.prepare(`
      INSERT INTO user_settings (
        id, user_name, english_level, learning_mode, daily_minutes,
        schedule_json, theme, voice_name, speech_speed, domain_focus,
        daily_vocab_goal, updated_at
      ) VALUES (1, ?, 'beginner', 'beginner', 30, ?, 'light', 'Kore', 'slow', ?, 5, ?)
    `).run(
      'Learner',
      JSON.stringify(DEFAULT_SCHEDULE),
      'Image retouching, photography, e-commerce, and international clients',
      now
    );
  }

  // 2. Seed all 10 core Grammar Lessons if lessons table is empty
  const lessonCountRow = db.prepare('SELECT COUNT(*) as cnt FROM lessons').get() as { cnt: number };
  if (lessonCountRow.cnt === 0) {
    const lessons: Array<Omit<GrammarLesson, 'id' | 'completed' | 'score' | 'completedAt'>> = [
      {
        slug: 'parts-of-speech',
        title: 'Parts of Speech (শব্দের শ্রেণিবিভাগ)',
        bengaliTitle: 'Noun, Pronoun, Verb, Adjective ও Adverb চেনার সহজ উপায়',
        level: 'beginner',
        mode: 'beginner',
        bengaliExplanation:
          'ইংরেজি বাক্যের প্রতিটি শব্দের আলাদা কাজ আছে। Noun হলো কোনো কিছুর নাম (যেমন: camera, client, Dhaka), Pronoun নামের বদলে বসে (I, you, he, it), Verb মানে কাজ করা (edit, send, speak), Adjective নামের গুণ বোঝায় (clean, sharp, fast), আর Adverb কাজের ধরন বোঝায় (carefully, quickly)।',
        examples: [
          { english: 'I edit product photos carefully.', bengali: 'আমি যত্ন সহকারে প্রোডাক্টের ছবি এডিট করি।', highlight: 'I (Pronoun), edit (Verb), photos (Noun), carefully (Adverb)' },
          { english: 'The client wants a clean background.', bengali: 'ক্লায়েন্ট একটি পরিষ্কার ব্যাকগ্রাউন্ড চান।', highlight: 'clean (Adjective), background (Noun)' },
        ],
        practicePrompt: 'Write one simple sentence about your work and identify the Noun and Verb.',
        quiz: [
          {
            id: 'pos-1',
            question: 'In "She sent a clear photo", which word is the Adjective?',
            options: ['She', 'sent', 'clear', 'photo'],
            correctIndex: 2,
            bengaliExplanation: '"clear" শব্দটি photo-এর গুণ বা অবস্থা বোঝাচ্ছে, তাই এটি Adjective।',
          },
          {
            id: 'pos-2',
            question: 'Which word is a Verb in "We deliver files quickly"?',
            options: ['We', 'deliver', 'files', 'quickly'],
            correctIndex: 1,
            bengaliExplanation: '"deliver" মানে পৌঁছে দেওয়া বা পাঠানো — এটি একটি কাজ, তাই এটি Verb।',
          },
        ],
      },
      {
        slug: 'tenses-basics',
        title: 'Present, Past & Future Tenses',
        bengaliTitle: 'বর্তমান, অতীত ও ভবিষ্যৎ কাল (সহজ নিয়ম)',
        level: 'beginner',
        mode: 'beginner',
        bengaliExplanation:
          'কথা বলার সময় সবচেয়ে জরুরি হলো সময়ের সঠিক ব্যবহার। প্রতিদিন ঘটে এমন কাজে Present Simple (I work), এখন চলছে এমন কাজে Present Continuous (I am working), হয়ে গেছে এমন কাজে Past Simple (I finished yesterday), আর পরে হবে এমন কাজে Future (I will send tomorrow) ব্যবহার করুন।',
        examples: [
          { english: 'I usually work from 9 AM.', bengali: 'আমি সাধারণত সকাল ৯টা থেকে কাজ করি। (Present Simple)' },
          { english: 'I am retouching your portraits right now.', bengali: 'আমি এই মুহূর্তে আপনার পোর্ট্রেট রিটাচ করছি। (Present Continuous)' },
          { english: 'I completed 50 images yesterday.', bengali: 'আমি গতকাল ৫০টি ছবি শেষ করেছি। (Past Simple)' },
          { english: 'I will send the final files tonight.', bengali: 'আমি আজ রাতে ফাইনাল ফাইলগুলো পাঠিয়ে দেব। (Future)' },
        ],
        practicePrompt: 'Write one Past Simple sentence about what you did yesterday and one Future sentence about tomorrow.',
        quiz: [
          {
            id: 'ten-1',
            question: 'Which sentence correctly uses Present Continuous for right now?',
            options: ['I edit the image now.', 'I am editing the image now.', 'I edited the image now.', 'I will edit the image now.'],
            correctIndex: 1,
            bengaliExplanation: 'এই মুহূর্তে চলছে বোঝাতে am/is/are + verb-ing বসে: "I am editing..."।',
          },
          {
            id: 'ten-2',
            question: 'Choose the right Past Simple sentence:',
            options: ['I send the invoice yesterday.', 'I sending the invoice yesterday.', 'I sent the invoice yesterday.', 'I will sent the invoice yesterday.'],
            correctIndex: 2,
            bengaliExplanation: 'গতকাল (yesterday) বোঝাতে send-এর past form "sent" ব্যবহার করতে হবে।',
          },
        ],
      },
      {
        slug: 'articles-a-an-the',
        title: 'Articles: A, An, and The',
        bengaliTitle: 'কোথায় A, An এবং The বসবে',
        level: 'beginner',
        mode: 'beginner',
        bengaliExplanation:
          'একটি নির্দিষ্ট নয় এমন জিনিসের আগে "a" (ব্যঞ্জনধ্বনির আগে, যেমন: a photo) বা "an" (স্বরধ্বনি a/e/i/o/u-এর আগে, যেমন: an image, an hour) বসে। আর নির্দিষ্ট কোনো জিনিস বা আগে উল্লেখ করা জিনিসের আগে "the" বসে (যেমন: the client I worked with)।',
        examples: [
          { english: 'Please send me an original RAW file.', bengali: 'দয়া করে আমাকে একটি মূল RAW ফাইল পাঠান। ("original" স্বরধ্বনি দিয়ে শুরু, তাই an)' },
          { english: 'I fixed the shadow on the left side.', bengali: 'আমি বাম পাশের নির্দিষ্ট ছায়াটি ঠিক করেছি। (নির্দিষ্ট ছায়া, তাই the)' },
        ],
        practicePrompt: 'Write two short sentences: one using "an" and one using "the".',
        quiz: [
          {
            id: 'art-1',
            question: 'Fill in the blank: "It will take about ___ hour to finish."',
            options: ['a', 'an', 'the', 'no article'],
            correctIndex: 1,
            bengaliExplanation: '"hour" লেখায় h থাকলেও উচ্চারণ "আওয়ার" (স্বরধ্বনি), তাই এর আগে "an" বসে।',
          },
          {
            id: 'art-2',
            question: 'Fill in the blank: "Did you check ___ photos I sent this morning?"',
            options: ['a', 'an', 'the', 'some'],
            correctIndex: 2,
            bengaliExplanation: 'কোন ছবিগুলো তা নির্দিষ্ট ("I sent this morning"), তাই "the" বসবে।',
          },
        ],
      },
      {
        slug: 'prepositions-in-on-at',
        title: 'Prepositions: In, On, At, For, With',
        bengaliTitle: 'সময় ও স্থানের আগে সঠিক Preposition',
        level: 'beginner',
        mode: 'beginner',
        bengaliExplanation:
          'সময়ের ক্ষেত্রে ছোট থেকে বড় মনে রাখুন: নির্দিষ্ট সময় = at (at 5 PM), দিন বা তারিখ = on (on Monday), মাস/বছর/সকাল-বিকাল = in (in December, in the morning)। কাজের ক্ষেত্রে: কোনো কিছুর জন্য = for, কারো সাথে বা কোনো টুল দিয়ে = with।',
        examples: [
          { english: 'Our meeting is on Friday at 3 PM.', bengali: 'আমাদের মিটিং শুক্রবার বিকাল ৩টায়। (দিন = on, সময় = at)' },
          { english: 'I removed the dust with Photoshop.', bengali: 'আমি ফটোশপ দিয়ে ধুলাবালি সরিয়েছি।' },
        ],
        practicePrompt: 'Write a sentence saying what day and time you are available for a client call.',
        quiz: [
          {
            id: 'prep-1',
            question: 'Choose the correct preposition: "I can deliver the batch ___ Monday."',
            options: ['in', 'on', 'at', 'by to'],
            correctIndex: 1,
            bengaliExplanation: 'সপ্তাহের দিনের নামের আগে সবসময় "on" বসে (on Monday)।',
          },
          {
            id: 'prep-2',
            question: 'Choose the correct preposition: "Let us talk ___ 10:30 AM."',
            options: ['in', 'on', 'at', 'for'],
            correctIndex: 2,
            bengaliExplanation: 'ঘড়ির নির্দিষ্ট সময়ের আগে "at" বসে (at 10:30 AM)।',
          },
        ],
      },
      {
        slug: 'pronouns-usage',
        title: 'Pronouns & Possessives',
        bengaliTitle: 'I/Me/My এবং He/Him/His ব্যবহারের নিয়ম',
        level: 'beginner',
        mode: 'beginner',
        bengaliExplanation:
          'বাক্যের শুরুতে কাজ করা ব্যক্তি হলে Subject Pronoun (I, you, he, she, we, they) বসে। কাজের ফল যার ওপর পড়ে সেখানে Object Pronoun (me, you, him, her, us, them) বসে। আর মালিকানা বোঝাতে my, your, his, her, our, their বসে।',
        examples: [
          { english: 'Please send the feedback to me.', bengali: 'দয়া করে ফিডব্যাকটি আমাকে পাঠান। ("to I" ভুল, "to me" সঠিক)' },
          { english: 'We reviewed your product catalog.', bengali: 'আমরা আপনার প্রোডাক্ট ক্যাটালগ দেখেছি।' },
        ],
        practicePrompt: 'Write a polite sentence asking a client to share their files with you.',
        quiz: [
          {
            id: 'pro-1',
            question: 'Which sentence is correct?',
            options: ['Please call I later.', 'Please call me later.', 'Please call my later.', 'Me will call you later.'],
            correctIndex: 1,
            bengaliExplanation: 'Verb-এর পরে object হিসেবে "I" নয়, "me" বসে।',
          },
        ],
      },
      {
        slug: 'auxiliary-verbs',
        title: 'Auxiliary Verbs: Be, Do, Have, Can, Will',
        bengaliTitle: 'সাহায্যকারী ক্রিয়া (Am/Is/Are, Do/Does, Have/Has, Can)',
        level: 'beginner',
        mode: 'beginner',
        bengaliExplanation:
          'Auxiliary verb বাক্যকে প্রশ্নবোধক বা না-বোধক করতে এবং সক্ষমতা বোঝাতে সাহায্য করে। যেমন: "I can fix this" (আমি এটা ঠিক করতে পারব), "Do you need background removal?" (আপনার কি ব্যাকগ্রাউন্ড রিমুভাল দরকার?)। মনে রাখবেন: he/she/it-এর সাথে does এবং has বসে।',
        examples: [
          { english: 'Can I share a sample edit first?', bengali: 'আমি কি আগে একটি স্যাম্পল এডিট শেয়ার করতে পারি?' },
          { english: 'Does this order include color correction?', bengali: 'এই অর্ডারে কি কালার কারেকশন আছে?' },
        ],
        practicePrompt: 'Ask a polite question starting with "Can you..." or "Do you...".',
        quiz: [
          {
            id: 'aux-1',
            question: 'Choose the right auxiliary: "___ the client approved the sample?"',
            options: ['Do', 'Have', 'Has', 'Are'],
            correctIndex: 2,
            bengaliExplanation: '"the client" একজন (third person singular), তাই present perfect প্রশ্নে "Has" বসবে।',
          },
        ],
      },
      {
        slug: 'sentence-structure',
        title: 'English Sentence Structure (SVO)',
        bengaliTitle: 'ইংরেজি বাক্যের সঠিক গঠন (Subject + Verb + Object)',
        level: 'beginner',
        mode: 'beginner',
        bengaliExplanation:
          'বাংলায় ক্রিয়া বাক্যের শেষে বসে ("আমি ছবি এডিট করি"), কিন্তু ইংরেজিতে ক্রিয়া মাঝখানে বসে: Subject + Verb + Object ("I edit photos")। জায়গা ও সময় সাধারণত বাক্যের শেষে যায়: "I edit photos in my studio every morning."',
        examples: [
          { english: 'I retouch e-commerce photos every day.', bengali: 'আমি প্রতিদিন ই-কমার্স ছবি রিটাচ করি।' },
          { english: 'The studio needs natural skin texture.', bengali: 'স্টুডিওর স্বাভাবিক ত্বকের টেক্সচার প্রয়োজন।' },
        ],
        practicePrompt: 'Translate into English SVO order: "আমি আজ রাতে ফাইল পাঠাব।"',
        quiz: [
          {
            id: 'svo-1',
            question: 'Which sentence follows natural English word order?',
            options: ['Every day I photos edit.', 'I edit photos every day.', 'I every day photos edit.', 'Edit I photos every day.'],
            correctIndex: 1,
            bengaliExplanation: 'Subject (I) + Verb (edit) + Object (photos) + Time (every day) হলো সঠিক ক্রম।',
          },
        ],
      },
      {
        slug: 'question-formation',
        title: 'Asking Clear Questions (Wh- & Yes/No)',
        bengaliTitle: 'সঠিকভাবে প্রশ্ন করার নিয়ম (What, When, How, Could)',
        level: 'beginner',
        mode: 'professional',
        bengaliExplanation:
          'প্রশ্ন করার সময় Auxiliary Verb বা Wh-word আগে আসে: "What resolution do you need?" বা "When is the deadline?"। ক্লায়েন্টের সাথে ভদ্রভাবে কথা বলতে "Could you..." বা "Would you like..." ব্যবহার করলে খুব পেশাদার শোনায়।',
        examples: [
          { english: 'What file format would you prefer: JPEG or TIFF?', bengali: 'আপনি কোন ফাইল ফরম্যাট পছন্দ করবেন: JPEG নাকি TIFF?' },
          { english: 'How many images are in this batch?', bengali: 'এই ব্যাচে মোট কয়টি ছবি আছে?' },
        ],
        practicePrompt: 'Write two questions you would ask a new photography client.',
        quiz: [
          {
            id: 'qst-1',
            question: 'Which question is grammatically correct?',
            options: ['What you need for this project?', 'What do you need for this project?', 'What need you for this project?', 'You need what for this project?'],
            correctIndex: 1,
            bengaliExplanation: 'Present Simple প্রশ্নে Wh-word-এর পরে সাহায্যকারী "do" বসানো প্রয়োজন।',
          },
        ],
      },
      {
        slug: 'positive-negative-sentences',
        title: 'Positive & Negative Sentences',
        bengaliTitle: 'হ্যাঁ-বোধক এবং না-বোধক বাক্য তৈরি',
        level: 'beginner',
        mode: 'beginner',
        bengaliExplanation:
          'সাধারণ বাক্যকে না-বোধক করতে শুধু "no" বা "not" বসালে হবে না, সাহায্যকারী verb নিতে হবে: "I do not (don’t) understand" (আমি বুঝতে পারছি না), "It is not ready yet" (এটি এখনো প্রস্তুত নয়), "I didn’t receive the link" (আমি লিংকটি পাইনি)।',
        examples: [
          { english: 'I did not receive the Google Drive link yet.', bengali: 'আমি এখনো গুগল ড্রাইভের লিংকটি পাইনি।' },
          { english: 'We do not use heavy filters on skin.', bengali: 'আমরা ত্বকের ওপর অতিরিক্ত ফিল্টার ব্যবহার করি না।' },
        ],
        practicePrompt: 'Turn this positive sentence into negative: "I received the payment."',
        quiz: [
          {
            id: 'neg-1',
            question: 'Choose the correct negative sentence:',
            options: ['I no like this color tone.', 'I not like this color tone.', 'I do not like this color tone.', 'I am not like this color tone.'],
            correctIndex: 2,
            bengaliExplanation: 'সাধারণ ক্রিয়ার (like) আগে না-বোধক করতে "do not" (বা don’t) বসে।',
          },
        ],
      },
      {
        slug: 'common-bengali-english-mistakes',
        title: 'Common Mistakes & Client Polish',
        bengaliTitle: 'বাঙালি শিক্ষার্থীদের সাধারণ ভুল ও প্রফেশনাল সমাধান',
        level: 'beginner',
        mode: 'professional',
        bengaliExplanation:
          'কয়েকটি সাধারণ ভুল এড়িয়ে চলুন: "I am agree" নয়, বলুন "I agree"। "Give me a feedback" নয়, বলুন "Give me feedback" (feedback গণনা করা যায় না)। "Discuss about the price" নয়, সরাসরি "Discuss the price" বলুন। "Return back" নয়, শুধু "return" বলুন।',
        examples: [
          { english: 'Wrong: Let us discuss about the pricing. -> Right: Let us discuss the pricing.', bengali: '"discuss"-এর পর "about" বসে না।' },
          { english: 'Wrong: I am agree with you. -> Right: I agree with you.', bengali: '"agree" নিজেই একটি verb, তাই এর আগে "am" বসে না।' },
        ],
        practicePrompt: 'Rewrite correctly: "Please give me a feedback so I can discuss about the changes."',
        quiz: [
          {
            id: 'cmn-1',
            question: 'Which sentence is natural and grammatically correct?',
            options: ['I am agree with your suggestion.', 'I agree with your suggestion.', 'I agreeing with your suggestion.', 'I have agree with your suggestion.'],
            correctIndex: 1,
            bengaliExplanation: '"agree" একটি ক্রিয়া (verb), তাই সরাসরি "I agree" বলতে হবে।',
          },
        ],
      },
    ];

    const insertLesson = db.prepare(`
      INSERT INTO lessons (
        category, slug, title, bengali_title, level, mode,
        bengali_explanation, examples_json, practice_prompt, exercises_json
      ) VALUES ('grammar', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const lesson of lessons) {
      insertLesson.run(
        lesson.slug,
        lesson.title,
        lesson.bengaliTitle,
        lesson.level,
        lesson.mode,
        lesson.bengaliExplanation,
        JSON.stringify(lesson.examples),
        lesson.practicePrompt,
        JSON.stringify(lesson.quiz)
      );
    }
  }

  // 3. Seed Vocabulary (Everyday Beginner + Image Retouching / Photography / Freelancing)
  const vocabCountRow = db.prepare('SELECT COUNT(*) as cnt FROM vocabulary').get() as { cnt: number };
  if (vocabCountRow.cnt === 0) {
    const words: Array<Omit<VocabularyWord, 'id' | 'saved' | 'learned' | 'difficult' | 'timesReviewed' | 'lastReviewedAt' | 'createdAt'>> = [
      {
        word: 'Clarify',
        bengaliMeaning: 'পরিষ্কারভাবে বুঝিয়ে দেওয়া বা স্পষ্ট করা',
        pronunciation: 'KLAR-uh-fy (/ˈklær.ɪ.faɪ/)',
        exampleSentence: 'Could you clarify what background color you want for the product photos?',
        bengaliExplanation: 'কোনো বিষয় অস্পষ্ট থাকলে ক্লায়েন্ট বা সহকর্মীকে সহজভাবে বুঝিয়ে নিতে বলতে এই শব্দটি ব্যবহার করা হয়।',
        relatedWords: ['explain', 'confirm', 'specify'],
        category: 'client_communication',
      },
      {
        word: 'Deadline',
        bengaliMeaning: 'কাজ জমা দেওয়ার নির্ধারিত শেষ সময়',
        pronunciation: 'DED-line (/ˈded.laɪn/)',
        exampleSentence: 'What is your deadline for the 30 wedding portraits?',
        bengaliExplanation: 'প্রজেক্ট বা অর্ডার ডেলিভারির শেষ সময় জিজ্ঞাসা করতে বা জানাতে ব্যবহৃত হয়।',
        relatedWords: ['due date', 'timeline', 'schedule'],
        category: 'client_communication',
      },
      {
        word: 'Resolution',
        bengaliMeaning: 'ছবির স্পষ্টতা বা পিক্সেল মান',
        pronunciation: 'rez-uh-LOO-shun (/ˌrez.əˈluː.ʃən/)',
        exampleSentence: 'Please upload high-resolution files so we can retouch fine details.',
        bengaliExplanation: 'ফটোগ্রাফি এবং ইমেজ রিটাচিং-এ ছবির গুণমান বা ডিটেইল বোঝাতে খুব প্রয়োজনীয় শব্দ।',
        relatedWords: ['sharpness', 'pixel quality', 'dimension'],
        category: 'retouching',
      },
      {
        word: 'Natural',
        bengaliMeaning: 'স্বাভাবিক বা কৃত্রিম নয় এমন',
        pronunciation: 'NACH-ur-ul (/ˈnætʃ.ər.əl/)',
        exampleSentence: 'I kept the skin texture natural without over-smoothing.',
        bengaliExplanation: 'পোর্ট্রেট রিটাচিং বা কথা বলার সময় স্বাভাবিক লুক বোঝাতে এটি ব্যবহৃত হয়।',
        relatedWords: ['realistic', 'authentic', 'organic'],
        category: 'retouching',
      },
      {
        word: 'Revision',
        bengaliMeaning: 'সংশোধন বা পুনরায় পরিবর্তন',
        pronunciation: 'ri-VIZH-un (/rɪˈvɪʒ.ən/)',
        exampleSentence: 'Two free revisions are included in this retouching package.',
        bengaliExplanation: 'ক্লায়েন্ট ছবি দেখার পর ছোট কোনো পরিবর্তন চাইলে তাকে revision বলে।',
        relatedWords: ['edit', 'adjustment', 'update'],
        category: 'client_communication',
      },
      {
        word: 'Appreciate',
        bengaliMeaning: 'কৃতজ্ঞতা প্রকাশ করা বা প্রশংসা করা',
        pronunciation: 'uh-PREE-shee-ayt (/əˈpriː.ʃi.eɪt/)',
        exampleSentence: 'Thank you for your quick reply. I really appreciate it.',
        bengaliExplanation: 'ক্লায়েন্ট বা যে কারো সাহায্য বা দ্রুত উত্তরের জন্য ভদ্রভাবে ধন্যবাদ জানাতে এটি দারুণ শব্দ।',
        relatedWords: ['value', 'thank', 'respect'],
        category: 'beginner',
      },
      {
        word: 'Background',
        bengaliMeaning: 'পেছনের অংশ বা পটভূমি',
        pronunciation: 'BAK-grownd (/ˈbæk.ɡraʊnd/)',
        exampleSentence: 'We can remove the messy background and replace it with pure white.',
        bengaliExplanation: 'ই-কমার্স প্রোডাক্ট ফটোগ্রাফিতে পেছনের দৃশ্য বদলানো বা পরিষ্কার করার কথা বলতে ব্যবহৃত হয়।',
        relatedWords: ['backdrop', 'clipping path', 'cutout'],
        category: 'retouching',
      },
      {
        word: 'Consistent',
        bengaliMeaning: 'সামঞ্জস্যপূর্ণ বা সবসময় একই মানের',
        pronunciation: 'kun-SIS-tunt (/kənˈsɪs.tənt/)',
        exampleSentence: 'Our goal is to keep the lighting consistent across your whole store.',
        bengaliExplanation: 'সবগুলো ছবিতে একই রকম কালার বা প্রতিদিনের পড়াশোনায় নিয়মিত থাকার অর্থে ব্যবহৃত হয়।',
        relatedWords: ['uniform', 'steady', 'regular'],
        category: 'retouching',
      },
      {
        word: 'Comfortable',
        bengaliMeaning: 'স্বস্তিদায়ক বা সহজবোধ করা',
        pronunciation: 'KUMF-tur-bul (/ˈkʌm.fər.tə.bəl/)',
        exampleSentence: 'I feel more comfortable speaking English every day.',
        bengaliExplanation: 'নিজের আত্মবিশ্বাস বা স্বাচ্ছন্দ্য বোঝাতে দৈনন্দিন কথোপকথনে খুব কাজে আসে।',
        relatedWords: ['confident', 'relaxed', 'at ease'],
        category: 'beginner',
      },
      {
        word: 'Estimate',
        bengaliMeaning: 'আনুমানিক হিসাব বা সম্ভাব্য মূল্য',
        pronunciation: 'ES-tih-mayt (/ˈes.tɪ.meɪt/)',
        exampleSentence: 'I can send you a price estimate after checking the sample images.',
        bengaliExplanation: 'কাজ শুরু করার আগে ক্লায়েন্টকে খরচ বা সময়ের আনুমানিক ধারণা দিতে ব্যবহৃত হয়।',
        relatedWords: ['quote', 'pricing', 'budget'],
        category: 'client_communication',
      },
    ];

    const insertVocab = db.prepare(`
      INSERT INTO vocabulary (
        word, bengali_meaning, pronunciation, example_sentence,
        bengali_explanation, related_words_json, category, saved, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    for (const w of words) {
      insertVocab.run(
        w.word,
        w.bengaliMeaning,
        w.pronunciation,
        w.exampleSentence,
        w.bengaliExplanation,
        JSON.stringify(w.relatedWords),
        w.category,
        now
      );
    }
  }

  // 4. Seed Listening Exercises
  const listeningCountRow = db.prepare('SELECT COUNT(*) as cnt FROM listening_exercises').get() as { cnt: number };
  if (listeningCountRow.cnt === 0) {
    const exercises: Array<Omit<ListeningExercise, 'id' | 'completed' | 'score' | 'completedAt'>> = [
      {
        title: 'Morning Greeting & Daily Routine',
        mode: 'beginner',
        level: 'beginner',
        transcript:
          'Good morning! My name is Rahim and I live in Dhaka. Every morning, I drink a cup of tea and check my messages at nine o’clock. After breakfast, I turn on my computer and start working on my photo editing projects. In the evening, I practice English for thirty minutes because I want to talk smoothly with international clients.',
        bengaliSummary:
          'সকালের অভিবাদন ও দৈনন্দিন রুটিন: রহিম ঢাকায় থাকেন, সকাল ৯টায় চা খেয়ে মেসেজ চেক করেন, এরপর ফটো এডিটিংয়ের কাজ শুরু করেন এবং সন্ধ্যায় ৩০ মিনিট ইংরেজি অনুশীলন করেন।',
        questions: [
          {
            id: 'lis-1-1',
            question: 'What time does Rahim check his messages?',
            options: ['At 8:00 AM', 'At 9:00 AM', 'At 10:00 AM', 'In the evening'],
            correctIndex: 1,
            bengaliExplanation: 'অডিওতে বলা হয়েছে: "check my messages at nine o’clock"।',
          },
          {
            id: 'lis-1-2',
            question: 'Why does he practice English for thirty minutes?',
            options: [
              'For a school exam',
              'To watch movies',
              'To talk smoothly with international clients',
              'To teach his friends',
            ],
            correctIndex: 2,
            bengaliExplanation: 'তিনি আন্তর্জাতিক ক্লায়েন্টদের সাথে সাবলীলভাবে কথা বলার জন্য ৩০ মিনিট অনুশীলন করেন।',
          },
        ],
      },
      {
        title: 'E-commerce Client Retouching Brief',
        mode: 'professional',
        level: 'beginner',
        transcript:
          'Hi! Thank you for accepting our retouching test. We have forty handbag photos for our online store. Please remove the wrinkles from the leather, keep the natural shadows under each bag, and export them on a pure white background. Our store launch is on Thursday, so we need the final files by Wednesday afternoon. Let me know your price per image.',
        bengaliSummary:
          'একজন ই-কমার্স ক্লায়েন্ট ৪০টি হ্যান্ডব্যাগের ছবি রিটাচ করার জন্য নির্দেশনা দিচ্ছেন: চামড়ার ভাঁজ দূর করতে হবে, নিচের স্বাভাবিক ছায়া রাখতে হবে এবং সাদা ব্যাকগ্রাউন্ডে বুধবার বিকালের মধ্যে পাঠাতে হবে।',
        questions: [
          {
            id: 'lis-2-1',
            question: 'How many handbag photos does the client have?',
            options: ['14 photos', '30 photos', '40 photos', '50 photos'],
            correctIndex: 2,
            bengaliExplanation: 'ক্লায়েন্ট বলেছেন "forty handbag photos" অর্থাৎ ৪০টি ছবি।',
          },
          {
            id: 'lis-2-2',
            question: 'What should happen to the shadows under each bag?',
            options: [
              'Delete all shadows completely',
              'Keep the natural shadows',
              'Make the shadows blue',
              'Add a dark grey floor',
            ],
            correctIndex: 1,
            bengaliExplanation: 'ক্লায়েন্ট বলেছেন "keep the natural shadows under each bag"।',
          },
          {
            id: 'lis-2-3',
            question: 'When does the client need the final files?',
            options: ['Monday morning', 'Wednesday afternoon', 'Thursday night', 'Friday'],
            correctIndex: 1,
            bengaliExplanation: 'ডেলিভারি সময় হলো "by Wednesday afternoon"।',
          },
        ],
      },
    ];

    const insertListening = db.prepare(`
      INSERT INTO listening_exercises (
        title, mode, level, transcript, bengali_summary, questions_json
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const ex of exercises) {
      insertListening.run(
        ex.title,
        ex.mode,
        ex.level,
        ex.transcript,
        ex.bengaliSummary,
        JSON.stringify(ex.questions)
      );
    }
  }
}

export function getSettings(db: DatabaseSync): UserSettings {
  const row = db.prepare('SELECT * FROM user_settings WHERE id = 1').get() as Record<string, unknown>;
  return {
    id: Number(row.id),
    userName: String(row.user_name),
    englishLevel: row.english_level as UserSettings['englishLevel'],
    learningMode: row.learning_mode as UserSettings['learningMode'],
    dailyMinutes: Number(row.daily_minutes),
    schedule: JSON.parse(String(row.schedule_json)) as DailyScheduleBlock[],
    theme: row.theme as UserSettings['theme'],
    voiceName: row.voice_name as UserSettings['voiceName'],
    speechSpeed: row.speech_speed as UserSettings['speechSpeed'],
    domainFocus: String(row.domain_focus),
    dailyVocabGoal: Number(row.daily_vocab_goal),
    updatedAt: String(row.updated_at),
  };
}
