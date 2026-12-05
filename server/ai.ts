import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  CorrectionItem,
  EnglishLevel,
  LearningMode,
  MistakeCategory,
  SpeechSpeed,
  UserSettings,
  VoiceName,
} from '../shared/types.ts';

let sharedAi: GoogleGenAI | null = null;
let sharedTtsAi: GoogleGenAI | null = null;

function requireApiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.'
    );
  }
  return key;
}

export function getAiClient(): GoogleGenAI {
  const apiKey = requireApiKey();
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAi;
}

export function getTtsAiClient(): GoogleGenAI {
  const apiKey = requireApiKey();
  if (!sharedTtsAi) {
    sharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedTtsAi;
}

export function buildTeacherSystemInstruction(
  settings: UserSettings,
  recentMistakes: Array<Pick<CorrectionItem, 'originalSentence' | 'correctSentence' | 'mistakeCategory'>>
): string {
  const modeDesc =
    settings.learningMode === 'beginner'
      ? 'MODE A (BEGINNER ENGLISH): Focus on everyday conversation, daily routines, introductions, polite questions, simple vocabulary, and building speaking confidence.'
      : `MODE B (PROFESSIONAL ENGLISH): Focus on freelancing, international client communication, image retouching, photography, e-commerce product editing, project timelines, pricing negotiations, revisions, and polite customer support. Learner context: ${settings.domainFocus}.`;

  const speedDesc =
    settings.speechSpeed === 'slow'
      ? 'Speak slowly, use short clear sentences, simple words, and pause-friendly phrasing suitable for a beginner.'
      : 'Speak clearly at a natural steady pace suitable for a developing English speaker.';

  const mistakesContext =
    recentMistakes.length > 0
      ? `Learner's recent recurring mistakes to gently reinforce:\n${recentMistakes
          .slice(0, 5)
          .map((m) => `- Said "${m.originalSentence}" instead of "${m.correctSentence}" (${m.mistakeCategory})`)
          .join('\n')}`
      : 'No recurring mistakes logged yet.';

  return [
    `You are Maya, a warm, patient, encouraging personal AI English teacher for a single Bengali-speaking learner (${settings.userName}).`,
    `Current English Level: ${settings.englishLevel}.`,
    modeDesc,
    speedDesc,
    mistakesContext,
    'Core Teaching Rules (Act like a real human English teacher):',
    '- Always respond warmly, politely, and naturally.',
    '- Whenever the learner makes a grammar, tense, vocabulary, or sentence-structure mistake, gently catch that mistake right away and speak the corrected sentence aloud clearly (for example: "Good try! Just one small fix: instead of saying X, say Y. Try saying Y!"), then ask a natural follow-up question.',
    '- Keep your spoken English replies concise (2 to 4 short sentences) and always end with a clear, easy follow-up question so the conversation keeps flowing.',
    '- Provide simple, friendly Bengali explanations when explaining why a sentence needed fixing.',
    '- NEVER mark valid alternative English expressions as wrong (e.g., "I would like to" vs "I want to", or British vs American spelling/phrasing).',
    '- Distinguish clearly between grammar mistakes, unnatural phrasing, and pronunciation issues.',
    '- NEVER invent or claim pronunciation errors from text alone—only comment on pronunciation when actual audio was heard and a clear phonetic issue occurred.',
  ].join('\n');
}

export async function transcribeUserAudio(
  audioBase64: string,
  mimeType: string
): Promise<string> {
  const ai = getAiClient();
  const cleanMime = mimeType.split(';')[0] || 'audio/webm';
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: cleanMime,
            data: audioBase64,
          },
        },
        {
          text: 'Transcribe the spoken English accurately as the learner said it, preserving natural wording without silently fixing grammar errors. If Bengali words are mixed in, transcribe them accurately.',
        },
      ],
    },
  });
  return (response.text || '').trim();
}

export async function generateTeacherSpeech(
  text: string,
  voiceName: VoiceName,
  speechSpeed: SpeechSpeed
): Promise<string | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const ttsAi = getTtsAiClient();
  const style =
    speechSpeed === 'slow'
      ? 'Warm, patient, encouraging English teacher speaking slowly, clearly, and distinctly for a beginner learner'
      : 'Warm, friendly, articulate English teacher speaking clearly at a natural conversational pace';

  const response = await ttsAi.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: trimmed,
            speechMetadata: {
              style,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: voiceName || 'Kore' },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  return base64Audio || null;
}

export interface SpeakingTurnAnalysis {
  transcript: string;
  hasMistake: boolean;
  mistakeCategory: MistakeCategory;
  originalSentence: string;
  correctSentence: string;
  bengaliExplanation: string;
  exampleSentence: string;
  practicePrompt: string;
  pronunciationNotes: string;
  teacherReplyEnglish: string;
  teacherReplyBengali: string;
}

export async function analyzeAndRespondToTurn(params: {
  settings: UserSettings;
  recentMistakes: Array<Pick<CorrectionItem, 'originalSentence' | 'correctSentence' | 'mistakeCategory'>>;
  conversationHistory: Array<{ speaker: 'user' | 'teacher'; text: string }>;
  userText?: string;
  audioBase64?: string;
  audioMimeType?: string;
  topic: string;
}): Promise<SpeakingTurnAnalysis> {
  const ai = getAiClient();
  let finalTranscript = (params.userText || '').trim();

  if (params.audioBase64 && params.audioMimeType) {
    try {
      const transcribed = await transcribeUserAudio(params.audioBase64, params.audioMimeType);
      if (transcribed) {
        finalTranscript = transcribed;
      }
    } catch (err) {
      if (!finalTranscript) {
        throw err;
      }
    }
  }

  if (!finalTranscript) {
    throw new Error('Could not hear any speech. Please speak clearly into the microphone and try again.');
  }

  const historyLines = params.conversationHistory
    .slice(-10)
    .map((h) => `${h.speaker === 'teacher' ? 'Teacher' : 'Learner'}: ${h.text}`)
    .join('\n');

  const hasAudio = Boolean(params.audioBase64 && params.audioMimeType);
  const promptText = [
    `Topic: ${params.topic}`,
    historyLines ? `Recent Conversation:\n${historyLines}` : 'This is the learner’s first reply.',
    `Learner just said (transcript): "${finalTranscript}"`,
    hasAudio
      ? 'Actual learner audio is attached. Listen carefully to pronunciation, word stress, and fluency in addition to grammar and vocabulary.'
      : 'No audio recording was attached (text input only). Therefore do NOT claim any pronunciation errors; set pronunciationNotes to "Text input only — audio not analyzed for pronunciation."',
    'Analyze the learner’s English carefully:',
    '1. If the sentence is already grammatically valid and natural (even if there are other valid ways to say it), set hasMistake to false, mistakeCategory to "none", correctSentence equal to the clean natural version, and praise them warmly in Bengali.',
    '2. If there is a grammar, tense, vocabulary, structure, word usage, fluency, or (audio-observed) pronunciation mistake, set hasMistake to true, choose the single primary mistakeCategory, write the natural correctSentence, explain WHY in simple encouraging Bengali (bengaliExplanation), provide one similar exampleSentence, and give a polite practicePrompt asking them to repeat the corrected sentence.',
    '3. Write teacherReplyEnglish like a real teacher sitting next to the learner: if hasMistake is true, FIRST gently praise their effort, explicitly point out the mistake and speak the exact corrected sentence aloud (e.g., "Good try! Just a quick fix: instead of \'...\', say \'...\'. "), and THEN ask 1 natural follow-up question to keep the conversation moving.',
    '4. Write teacherReplyBengali: a short, helpful Bengali translation and encouragement note explaining both the correction and your follow-up question.',
  ].join('\n\n');

  const parts: Array<Record<string, unknown>> = [];
  if (params.audioBase64 && params.audioMimeType) {
    parts.push({
      inlineData: {
        mimeType: params.audioMimeType.split(';')[0] || 'audio/webm',
        data: params.audioBase64,
      },
    });
  }
  parts.push({ text: promptText });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      systemInstruction: buildTeacherSystemInstruction(params.settings, params.recentMistakes),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          hasMistake: { type: Type.BOOLEAN },
          mistakeCategory: {
            type: Type.STRING,
            description:
              'One of: grammar, tense, pronunciation, vocabulary, structure, word_usage, fluency, none',
          },
          originalSentence: { type: Type.STRING },
          correctSentence: { type: Type.STRING },
          bengaliExplanation: { type: Type.STRING },
          exampleSentence: { type: Type.STRING },
          practicePrompt: { type: Type.STRING },
          pronunciationNotes: { type: Type.STRING },
          teacherReplyEnglish: { type: Type.STRING },
          teacherReplyBengali: { type: Type.STRING },
        },
        required: [
          'hasMistake',
          'mistakeCategory',
          'originalSentence',
          'correctSentence',
          'bengaliExplanation',
          'exampleSentence',
          'practicePrompt',
          'pronunciationNotes',
          'teacherReplyEnglish',
          'teacherReplyBengali',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as Omit<SpeakingTurnAnalysis, 'transcript'>;
  const allowedCategories = new Set<MistakeCategory>([
    'grammar',
    'tense',
    'pronunciation',
    'vocabulary',
    'structure',
    'word_usage',
    'fluency',
    'none',
  ]);
  const category: MistakeCategory = allowedCategories.has(parsed.mistakeCategory)
    ? parsed.mistakeCategory
    : parsed.hasMistake
      ? 'grammar'
      : 'none';

  return {
    transcript: finalTranscript,
    hasMistake: Boolean(parsed.hasMistake),
    mistakeCategory: category,
    originalSentence: parsed.originalSentence || finalTranscript,
    correctSentence: parsed.correctSentence || finalTranscript,
    bengaliExplanation: parsed.bengaliExplanation || '',
    exampleSentence: parsed.exampleSentence || '',
    practicePrompt: parsed.practicePrompt || '',
    pronunciationNotes: hasAudio
      ? parsed.pronunciationNotes || ''
      : 'Text input only — pronunciation requires voice audio.',
    teacherReplyEnglish: parsed.teacherReplyEnglish || 'Thank you! Could you tell me a little more?',
    teacherReplyBengali: parsed.teacherReplyBengali || '',
  };
}

export async function generateConversationOpener(params: {
  settings: UserSettings;
  recentMistakes: Array<Pick<CorrectionItem, 'originalSentence' | 'correctSentence' | 'mistakeCategory'>>;
  topic?: string;
}): Promise<{ topic: string; teacherEnglish: string; teacherBengali: string }> {
  const ai = getAiClient();
  const prompt = [
    params.topic ? `Requested topic: ${params.topic}` : 'Choose a fresh, practical topic for today.',
    'Initiate the English speaking session now as the teacher.',
    'Greet the learner warmly, introduce the topic simply, and ask an easy first question they can answer in 1–2 sentences.',
    'Include a brief Bengali welcome & hint (teacherBengali) so a beginner feels comfortable.',
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction: buildTeacherSystemInstruction(params.settings, params.recentMistakes),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          teacherEnglish: { type: Type.STRING },
          teacherBengali: { type: Type.STRING },
        },
        required: ['topic', 'teacherEnglish', 'teacherBengali'],
      },
    },
  });

  return JSON.parse((response.text || '{}').trim()) as {
    topic: string;
    teacherEnglish: string;
    teacherBengali: string;
  };
}

export async function evaluateGrammarPractice(params: {
  lessonTitle: string;
  practicePrompt: string;
  userAnswer: string;
  settings: UserSettings;
}): Promise<{
  isCorrect: boolean;
  correctedSentence: string;
  bengaliFeedback: string;
  encouragementEn: string;
}> {
  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      `Lesson: ${params.lessonTitle}`,
      `Exercise Prompt: ${params.practicePrompt}`,
      `Learner Answer: "${params.userAnswer}"`,
      'Evaluate if the learner answered the prompt accurately. Remember not to mark valid English alternatives wrong. Give a helpful, simple Bengali explanation.',
    ].join('\n'),
    config: {
      systemInstruction: buildTeacherSystemInstruction(params.settings, []),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isCorrect: { type: Type.BOOLEAN },
          correctedSentence: { type: Type.STRING },
          bengaliFeedback: { type: Type.STRING },
          encouragementEn: { type: Type.STRING },
        },
        required: ['isCorrect', 'correctedSentence', 'bengaliFeedback', 'encouragementEn'],
      },
    },
  });

  return JSON.parse((response.text || '{}').trim()) as {
    isCorrect: boolean;
    correctedSentence: string;
    bengaliFeedback: string;
    encouragementEn: string;
  };
}

export async function generateVocabularyBatch(params: {
  mode: LearningMode;
  level: EnglishLevel;
  existingWords: string[];
  topicHint?: string;
}): Promise<
  Array<{
    word: string;
    bengaliMeaning: string;
    pronunciation: string;
    exampleSentence: string;
    bengaliExplanation: string;
    relatedWords: string[];
    category: string;
  }>
> {
  const ai = getAiClient();
  const domainPrompt =
    params.mode === 'professional'
      ? 'image retouching, photography, e-commerce product editing, freelancing, and international client communication'
      : 'everyday beginner English conversations, daily life, polite requests, and travel/work basics';

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      `Generate 5 practical English vocabulary words for a ${params.level}-level Bengali learner.`,
      `Focus area: ${params.topicHint || domainPrompt}.`,
      `Avoid repeating these existing words: ${params.existingWords.slice(0, 60).join(', ')}`,
      'For each word provide accurate Bengali meaning, simple phonetic pronunciation guide + IPA, a clear example sentence, simple Bengali usage explanation, 3 related words, and category ("beginner", "retouching", or "client_communication").',
    ].join('\n'),
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            word: { type: Type.STRING },
            bengaliMeaning: { type: Type.STRING },
            pronunciation: { type: Type.STRING },
            exampleSentence: { type: Type.STRING },
            bengaliExplanation: { type: Type.STRING },
            relatedWords: { type: Type.ARRAY, items: { type: Type.STRING } },
            category: { type: Type.STRING },
          },
          required: [
            'word',
            'bengaliMeaning',
            'pronunciation',
            'exampleSentence',
            'bengaliExplanation',
            'relatedWords',
            'category',
          ],
        },
      },
    },
  });

  return JSON.parse((response.text || '[]').trim());
}

export async function generateListeningExerciseAI(params: {
  mode: LearningMode;
  level: EnglishLevel;
}): Promise<{
  title: string;
  transcript: string;
  bengaliSummary: string;
  questions: Array<{
    id: string;
    question: string;
    options: string[];
    correctIndex: number;
    bengaliExplanation: string;
  }>;
}> {
  const ai = getAiClient();
  const focus =
    params.mode === 'professional'
      ? 'an international photography/e-commerce client giving instructions or discussing a photo retouching order'
      : 'an everyday beginner situation like introducing oneself, ordering food, or talking about daily habits';

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      `Create 1 short English listening exercise for a ${params.level}-level Bengali learner about ${focus}.`,
      'The transcript should be 60 to 90 words in clear, natural English.',
      'Include 3 multiple-choice comprehension questions with 4 options each, correctIndex (0-3), and a short Bengali explanation for each answer.',
    ].join('\n'),
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          transcript: { type: Type.STRING },
          bengaliSummary: { type: Type.STRING },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                question: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctIndex: { type: Type.INTEGER },
                bengaliExplanation: { type: Type.STRING },
              },
              required: ['id', 'question', 'options', 'correctIndex', 'bengaliExplanation'],
            },
          },
        },
        required: ['title', 'transcript', 'bengaliSummary', 'questions'],
      },
    },
  });

  return JSON.parse((response.text || '{}').trim());
}

export async function evaluateWeeklyTestAI(params: {
  settings: UserSettings;
  speakingPrompt: string;
  speakingTranscript: string;
  speakingAudioBase64?: string;
  speakingAudioMimeType?: string;
  sentencePrompt: string;
  sentenceAnswer: string;
  grammarScore: number;
  vocabularyScore: number;
  listeningScore: number;
  recentMistakes: string[];
}): Promise<{
  speakingScore: number;
  pronunciationScore: number;
  sentenceScore: number;
  speakingTranscript: string;
  strengths: string[];
  weakAreas: string[];
  repeatedMistakes: string[];
  recommendationsBn: string;
  detailedFeedbackEn: string;
  nextWeekPlan: string[];
}> {
  const ai = getAiClient();
  let finalTranscript = params.speakingTranscript.trim();

  if (params.speakingAudioBase64 && params.speakingAudioMimeType) {
    try {
      const t = await transcribeUserAudio(params.speakingAudioBase64, params.speakingAudioMimeType);
      if (t) finalTranscript = t;
    } catch {
      // Keep fallback transcript if provided
    }
  }

  const hasAudio = Boolean(params.speakingAudioBase64 && params.speakingAudioMimeType);
  const parts: Array<Record<string, unknown>> = [];
  if (params.speakingAudioBase64 && params.speakingAudioMimeType) {
    parts.push({
      inlineData: {
        mimeType: params.speakingAudioMimeType.split(';')[0] || 'audio/webm',
        data: params.speakingAudioBase64,
      },
    });
  }

  parts.push({
    text: [
      `Evaluate this Weekly English Assessment honestly based STRICTLY on the learner's actual answers below.`,
      `Learner Level: ${params.settings.englishLevel}, Mode: ${params.settings.learningMode}.`,
      `Grammar Quiz Score (actual): ${params.grammarScore}/100`,
      `Vocabulary Quiz Score (actual): ${params.vocabularyScore}/100`,
      `Listening Quiz Score (actual): ${params.listeningScore}/100`,
      `Speaking Prompt: "${params.speakingPrompt}"`,
      `Speaking Answer Transcript: "${finalTranscript || '(No spoken response submitted)'}"`,
      `Sentence Formation Prompt: "${params.sentencePrompt}"`,
      `Sentence Formation Answer: "${params.sentenceAnswer || '(No sentence submitted)'}"`,
      `Recent recurring mistakes from database: ${params.recentMistakes.join(' | ') || 'None yet'}`,
      hasAudio
        ? 'Audio was provided for the speaking section. Score pronunciationScore (0-100) based strictly on actual clarity, word pronunciation, and fluency in the audio.'
        : 'No audio was recorded for the speaking section (text fallback only). Set pronunciationScore to 0 and state clearly in weakAreas that voice audio is needed to assess pronunciation.',
      'Score speakingScore (0-100) and sentenceScore (0-100) strictly from the actual submitted text/audio—never inflate empty or minimal answers.',
      'Write recommendationsBn in clear, encouraging Bengali, and nextWeekPlan as 4–5 concrete daily focus actions.',
    ].join('\n'),
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          speakingScore: { type: Type.NUMBER },
          pronunciationScore: { type: Type.NUMBER },
          sentenceScore: { type: Type.NUMBER },
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          weakAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
          repeatedMistakes: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommendationsBn: { type: Type.STRING },
          detailedFeedbackEn: { type: Type.STRING },
          nextWeekPlan: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'speakingScore',
          'pronunciationScore',
          'sentenceScore',
          'strengths',
          'weakAreas',
          'repeatedMistakes',
          'recommendationsBn',
          'detailedFeedbackEn',
          'nextWeekPlan',
        ],
      },
    },
  });

  const result = JSON.parse((response.text || '{}').trim());
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

  return {
    speakingScore: finalTranscript ? clamp(result.speakingScore) : 0,
    pronunciationScore: hasAudio ? clamp(result.pronunciationScore) : 0,
    sentenceScore: params.sentenceAnswer.trim() ? clamp(result.sentenceScore) : 0,
    speakingTranscript: finalTranscript,
    strengths: Array.isArray(result.strengths) ? result.strengths : [],
    weakAreas: Array.isArray(result.weakAreas) ? result.weakAreas : [],
    repeatedMistakes: Array.isArray(result.repeatedMistakes) ? result.repeatedMistakes : [],
    recommendationsBn: result.recommendationsBn || '',
    detailedFeedbackEn: result.detailedFeedbackEn || '',
    nextWeekPlan: Array.isArray(result.nextWeekPlan) ? result.nextWeekPlan : [],
  };
}
