import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import { AppLanguage } from '@/services/i18n';
import { AssistantResponsePayload } from '@/services/citizenAssistantEngine';

/**
 * Primary and fallback BCP-47 locales for all 10 GeoSense languages.
 * Used for both offline/online Text-to-Speech and Speech-to-Text.
 */
export const LANGUAGE_LOCALE_CANDIDATES: Record<AppLanguage, string[]> = {
  en: ['en-IN', 'en-US', 'en-GB'],
  hi: ['hi-IN'],
  kn: ['kn-IN'],
  as: ['as-IN', 'bn-IN', 'en-IN'],
  kha: ['kha-IN', 'en-IN'],
  grt: ['grt-IN', 'en-IN'],
  mni: ['mni-IN', 'bn-IN', 'en-IN'],
  lus: ['lus-IN', 'en-IN'],
  ne: ['ne-NP', 'ne-IN', 'hi-IN'],
  bn: ['bn-IN', 'bn-BD'],
};

let cachedVoices: Speech.Voice[] | null = null;

export async function getAvailableTtsVoices(): Promise<Speech.Voice[]> {
  if (cachedVoices) return cachedVoices;
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    cachedVoices = Array.isArray(voices) ? voices : [];
    return cachedVoices;
  } catch {
    return [];
  }
}

/**
 * Resolves the best installed TTS locale & voice identifier for the user's language.
 * Falls back gracefully to regional/English locales if a minor language pack is absent.
 */
export async function resolveTtsLocaleAndVoice(
  language: AppLanguage
): Promise<{ locale: string; voiceIdentifier?: string; isExactMatch: boolean }> {
  const candidates = LANGUAGE_LOCALE_CANDIDATES[language] || ['en-IN', 'en-US'];
  const voices = await getAvailableTtsVoices();

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const base = candidate.split('-')[0].toLowerCase();
    const match = voices.find((v) => {
      const vLang = (v.language || '').toLowerCase();
      return vLang === candidate.toLowerCase() || vLang.startsWith(`${base}-`) || vLang === base;
    });
    if (match) {
      return {
        locale: match.language || candidate,
        voiceIdentifier: match.identifier,
        isExactMatch: i === 0,
      };
    }
  }

  return {
    locale: candidates[0],
    voiceIdentifier: undefined,
    isExactMatch: false,
  };
}

/**
 * Formats an assistant response payload into clear, natural spoken text.
 */
export function buildSpokenAssistantText(msg: AssistantResponsePayload): string {
  const parts: string[] = [];
  if (msg.title) parts.push(msg.title);
  if (msg.summary) parts.push(msg.summary);
  if (Array.isArray(msg.steps) && msg.steps.length > 0) {
    const topSteps = msg.steps.slice(0, 5);
    topSteps.forEach((step, idx) => {
      parts.push(`Step ${idx + 1}: ${step}`);
    });
  }
  if (msg.riskSummary && typeof msg.riskSummary.score === 'number') {
    parts.push(
      `Current risk index is ${Math.round(msg.riskSummary.score)} out of 100, ${msg.riskSummary.category || ''}.`
    );
  }
  return parts.join('. ');
}

export async function stopSpeaking(): Promise<void> {
  try {
    await Speech.stop();
  } catch {
    // ignore
  }
}

export async function speakTextInLanguage(
  text: string,
  language: AppLanguage,
  callbacks?: {
    onStart?: () => void;
    onDone?: () => void;
    onError?: () => void;
  }
): Promise<void> {
  const clean = text.trim();
  if (!clean) {
    callbacks?.onDone?.();
    return;
  }

  await stopSpeaking();
  const { locale, voiceIdentifier } = await resolveTtsLocaleAndVoice(language);

  Speech.speak(clean, {
    language: locale,
    voice: Platform.OS === 'web' ? undefined : voiceIdentifier,
    rate: 0.96,
    pitch: 1.0,
    onStart: callbacks?.onStart,
    onDone: callbacks?.onDone,
    onStopped: callbacks?.onDone,
    onError: callbacks?.onError,
  });
}

/**
 * Safely resolves the best STT locale for a given AppLanguage.
 */
export function getPreferredSttLocale(language: AppLanguage): string {
  const candidates = LANGUAGE_LOCALE_CANDIDATES[language] || ['en-IN'];
  return candidates[0];
}
