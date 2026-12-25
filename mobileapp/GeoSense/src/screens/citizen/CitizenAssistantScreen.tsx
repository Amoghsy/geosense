import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Linking,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { useApp } from '@/context/AppContext';
import { geoSenseApi } from '@/services/api';
import { AppLanguage, getLanguageOption } from '@/services/i18n';
import {
  buildSpokenAssistantText,
  getPreferredSttLocale,
  LANGUAGE_LOCALE_CANDIDATES,
  speakTextInLanguage,
  stopSpeaking,
} from '@/services/voiceService';
import { LanguagePickerModal } from '@/components/LanguagePickerModal';
import { EmergencyContactsModal } from '@/components/EmergencyContactsModal';
import {
  ChatbotAvatar,
  ChatbotHeroGraphic,
  RiskGaugeBar,
  TypingIndicatorBubble,
} from '@/components/ChatbotGraphics';
import {
  AssistantResponsePayload,
  generateCitizenAssistantResponse,
} from '@/services/citizenAssistantEngine';
import {
  deleteAllLocalModels,
  downloadLocalModel,
  getInstalledLocalModel,
  isLlamaNativeSupported,
  LOCAL_MODEL_CATALOG,
  LocalModelId,
} from '@/services/localLlmService';
import { KnowledgeEntry, KNOWLEDGE_PACK_VERSION } from '@/services/emergencyKnowledgePack';
import {
  clearAssistantHistory,
  enqueueAssistantFeedback,
  loadAssistantConsent,
  loadAssistantHistory,
  loadAssistantKnowledgeCache,
  loadPendingAssistantFeedback,
  markAssistantFeedbackSynced,
  saveAssistantConsent,
  saveAssistantKnowledgeCache,
  saveAssistantMessage,
} from '@/services/offlineStorage';

interface UserChatMessage {
  id: string;
  sender: 'user';
  text: string;
  createdAt: string;
}

type ChatMessage = UserChatMessage | AssistantResponsePayload;

const QUICK_CHIPS = [
  'There is a landslide near me',
  'Find the nearest safe shelter',
  'What should I do right now?',
  'I am trapped or injured',
  'Show emergency contacts',
  'Help me understand my current risk',
];

function formatMessageTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function CitizenAssistantScreen() {
  const {
    goBack,
    navigate,
    isOnline,
    selectedLocation,
    dashboardBundle,
    language,
  } = useApp();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [extraKnowledge, setExtraKnowledge] = useState<KnowledgeEntry[]>([]);
  const [saveHistoryConsent, setSaveHistoryConsent] = useState(true);
  const [langModalOpen, setLangModalOpen] = useState(false);
  const [contactsModalOpen, setContactsModalOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [feedbackSentIds, setFeedbackSentIds] = useState<Record<string, string>>({});
  const [installedModelId, setInstalledModelId] = useState<LocalModelId | null>(null);
  const [installedModelMb, setInstalledModelMb] = useState<number>(0);
  const [modelDownloadPct, setModelDownloadPct] = useState<number | null>(null);
  const [voiceAutoSpeak, setVoiceAutoSpeak] = useState<boolean>(true);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [voiceStatusNote, setVoiceStatusNote] = useState<string | null>(null);
  const voiceTriggeredRef = useRef<boolean>(false);
  const scrollRef = useRef<any>(null);
  const insets = useSafeAreaInsets();

  const activeLang = getLanguageOption(language);

  useEffect(() => {
    return () => {
      stopSpeaking();
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // ignore
      }
    };
  }, []);

  useSpeechRecognitionEvent('start', () => {
    setIsListening(true);
    setVoiceStatusNote(null);
  });

  useSpeechRecognitionEvent('end', () => {
    setIsListening(false);
  });

  useSpeechRecognitionEvent('result', (event) => {
    const transcript = event.results?.[0]?.transcript?.trim() || '';
    if (!transcript) return;
    setInput(transcript);
    if (event.isFinal) {
      setIsListening(false);
      voiceTriggeredRef.current = true;
      handleSend(transcript);
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    setIsListening(false);
    const code = event?.error;
    if (code === 'aborted' || code === 'no-speech') return;

    const preferredLocale = getPreferredSttLocale(language);
    if ((code === 'language-not-supported' || code === 'service-not-allowed') && Platform.OS === 'android') {
      Alert.alert(
        'Offline Voice Pack Needed',
        `Speech recognition for ${activeLang.label} (${preferredLocale}) is not installed on this device yet.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Download Pack',
            onPress: async () => {
              try {
                await ExpoSpeechRecognitionModule.androidTriggerOfflineModelDownload({
                  locale: preferredLocale,
                });
              } catch {
                Alert.alert('Download Unavailable', 'Open Android Settings → Languages & Input → On-device speech recognition to download.');
              }
            },
          },
        ]
      );
      return;
    }

    setVoiceStatusNote(event?.message || 'Voice input could not recognize speech.');
  });

  useEffect(() => {
    (async () => {
      const consent = await loadAssistantConsent();
      setSaveHistoryConsent(consent);
      if (consent) {
        const saved = await loadAssistantHistory();
        if (saved.length > 0) setMessages(saved);
      }
      const cachedKp = await loadAssistantKnowledgeCache();
      if (cachedKp.length > 0) setExtraKnowledge(cachedKp);
      const lm = await getInstalledLocalModel();
      setInstalledModelId(lm.modelId);
      setInstalledModelMb(lm.sizeBytes > 0 ? Math.round(lm.sizeBytes / (1024 * 1024)) : 0);

      if (isOnline) {
        // Sync latest reviewed knowledge pack & flush any pending de-identified feedback
        geoSenseApi
          .getKnowledgePack()
          .then(async (res) => {
            if (Array.isArray(res?.entries) && res.entries.length > 0) {
              const mapped: KnowledgeEntry[] = res.entries.map((e: any) => ({
                entryId: e.entry_id,
                version: e.version,
                language: e.language,
                intent: e.intent,
                title: e.title,
                steps: e.steps || [],
                source: e.source,
                reviewedBy: e.reviewed_by,
                reviewDate: e.review_date,
              }));
              setExtraKnowledge(mapped);
              await saveAssistantKnowledgeCache(mapped);
            }
          })
          .catch(() => {});

        const pendingFb = await loadPendingAssistantFeedback();
        for (const item of pendingFb) {
          try {
            await geoSenseApi.submitAssistantFeedback(item.payload);
            await markAssistantFeedbackSynced(item.feedbackId);
          } catch {
            // keep queued
          }
        }
      }
    })();
  }, [isOnline]);

  const call112 = async () => {
    try {
      await Linking.openURL('tel:112');
    } catch {
      setContactsModalOpen(true);
    }
  };

  const speakAssistantMsg = async (msg: AssistantResponsePayload) => {
    if (speakingMsgId === msg.id) {
      await stopSpeaking();
      setSpeakingMsgId(null);
      return;
    }
    const spoken = buildSpokenAssistantText(msg);
    const targetLang = (msg.language as AppLanguage) || language;
    setSpeakingMsgId(msg.id);
    await speakTextInLanguage(spoken, targetLang, {
      onStart: () => setSpeakingMsgId(msg.id),
      onDone: () => setSpeakingMsgId((prev) => (prev === msg.id ? null : prev)),
      onError: () => setSpeakingMsgId((prev) => (prev === msg.id ? null : prev)),
    });
  };

  const toggleVoiceInput = async () => {
    if (isListening) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        setIsListening(false);
      }
      return;
    }

    await stopSpeaking();
    setSpeakingMsgId(null);
    setVoiceStatusNote(null);

    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Microphone Permission Required',
          'Allow microphone and speech recognition permissions to talk to GeoSense AI.'
        );
        return;
      }

      const supportsOnDevice = ExpoSpeechRecognitionModule.supportsOnDeviceRecognition();
      const candidates = LANGUAGE_LOCALE_CANDIDATES[language] || ['en-IN'];
      let chosenLocale = candidates[0];
      let useOnDevice = !isOnline && supportsOnDevice;

      if (supportsOnDevice) {
        try {
          const supported = await ExpoSpeechRecognitionModule.getSupportedLocales({});
          const installed = (supported?.installedLocales || []).map((l) => l.toLowerCase());
          const allLocales = (supported?.locales || []).map((l) => l.toLowerCase());

          const installedMatch = candidates.find((c) => installed.includes(c.toLowerCase()));
          if (installedMatch) {
            chosenLocale = installedMatch;
          } else if (!isOnline) {
            // Offline fallback to any installed Indian/English pack if exact regional pack isn't downloaded
            const fallbackInstalled = installed.find((l) => l.startsWith('en-')) || installed[0];
            if (fallbackInstalled) {
              chosenLocale = fallbackInstalled;
            } else {
              useOnDevice = false;
            }
          } else {
            const onlineMatch = candidates.find((c) => allLocales.includes(c.toLowerCase()));
            if (onlineMatch) chosenLocale = onlineMatch;
          }
        } catch {
          // keep default chosenLocale
        }
      }

      ExpoSpeechRecognitionModule.start({
        lang: chosenLocale,
        interimResults: true,
        maxAlternatives: 1,
        continuous: false,
        requiresOnDeviceRecognition: useOnDevice,
        addsPunctuation: true,
        androidIntentOptions: {
          EXTRA_PREFER_OFFLINE: !isOnline,
        },
      });
    } catch (err: any) {
      setIsListening(false);
      Alert.alert(
        'Voice Input Unavailable',
        err?.message || 'Speech recognition requires a rebuilt Android dev/release build.'
      );
    }
  };

  const handleSend = async (overrideText?: string) => {
    const query = (overrideText ?? input).trim();
    if (!query || sending) return;
    if (!overrideText) setInput('');
    const shouldAutoSpeak = voiceAutoSpeak || voiceTriggeredRef.current;
    voiceTriggeredRef.current = false;

    if (query.toLowerCase().includes('emergency contacts')) {
      setContactsModalOpen(true);
    }

    const userMsg: UserChatMessage = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: 'user',
      text: query,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (saveHistoryConsent) {
      saveAssistantMessage(userMsg).catch(() => {});
    }

    setSending(true);
    try {
      const response = await generateCitizenAssistantResponse({
        query,
        language,
        locationName: selectedLocation.name,
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        locationId: selectedLocation.locationId,
        cachedBundle: dashboardBundle,
        extraKnowledgeEntries: extraKnowledge,
        sessionId,
        isOnlineHint: isOnline,
      });

      if (response.sessionId) setSessionId(response.sessionId);
      setMessages((prev) => [...prev, response]);
      if (saveHistoryConsent) {
        saveAssistantMessage(response).catch(() => {});
      }
      if (shouldAutoSpeak) {
        speakAssistantMsg(response);
      }
    } finally {
      setSending(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
    }
  };

  const handleFeedback = async (
    msg: AssistantResponsePayload,
    rating: 'helpful' | 'not_helpful',
    issueType = 'none'
  ) => {
    const fbId = `afb_${Date.now()}`;
    const payload = {
      rating,
      issue_type: issueType,
      language: msg.language,
      intent: msg.intent,
      offline_mode: msg.mode === 'offline_deterministic',
    };
    setFeedbackSentIds((prev) => ({ ...prev, [msg.id]: rating }));
    try {
      if (isOnline) {
        await geoSenseApi.submitAssistantFeedback(payload);
      } else {
        await enqueueAssistantFeedback(fbId, payload);
      }
    } catch {
      await enqueueAssistantFeedback(fbId, payload);
    }
  };

  const handleToggleConsent = async () => {
    const next = !saveHistoryConsent;
    setSaveHistoryConsent(next);
    await saveAssistantConsent(next);
    if (!next) {
      await clearAssistantHistory();
    }
  };

  const handleClearHistory = () => {
    Alert.alert(
      'Delete Chat History',
      'Delete all locally saved assistant messages from this device?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await clearAssistantHistory();
            setMessages([]);
            setSessionId(undefined);
          },
        },
      ]
    );
  };

  return (
    <View style={styles.safeArea}>
      {/* Top Emergency Assistant Header */}
      <View style={[styles.headerContainer, { paddingTop: Math.max(insets.top, 10) + 4 }]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={goBack} style={styles.iconBtn}>
            <Feather name="arrow-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <ChatbotAvatar size={36} isOnline={isOnline} showStatusDot />
          <View style={styles.headerTextCol}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              GeoSense AI
            </Text>
            <Text style={styles.headerSub} numberOfLines={1} ellipsizeMode="tail">
              {selectedLocation.name} · {isOnline ? 'Online' : 'Offline'}
            </Text>
          </View>
          <TouchableOpacity style={styles.call112Btn} onPress={call112}>
            <Ionicons name="call" size={14} color="#FFFFFF" />
            <Text style={styles.call112Text}>112</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setPrivacyOpen((v) => !v)} style={styles.iconBtn}>
            <Feather name="shield" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        {/* Secondary Compact Controls Row */}
        <View style={styles.headerControlsRow}>
          <TouchableOpacity
            style={[styles.langPill, voiceAutoSpeak && styles.voicePillActive]}
            onPress={async () => {
              const next = !voiceAutoSpeak;
              setVoiceAutoSpeak(next);
              if (!next) {
                await stopSpeaking();
                setSpeakingMsgId(null);
              }
            }}>
            <Feather name={voiceAutoSpeak ? 'volume-2' : 'volume-x'} size={13} color="#FFFFFF" />
            <Text style={styles.langPillText}>{voiceAutoSpeak ? 'Voice On' : 'Muted'}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.langPill} onPress={() => setLangModalOpen(true)}>
            <MaterialCommunityIcons name="translate" size={13} color="#FFFFFF" />
            <Text style={styles.langPillText}>{activeLang.nativeLabel}</Text>
          </TouchableOpacity>

          {messages.length > 0 && (
            <TouchableOpacity style={styles.langPill} onPress={handleClearHistory}>
              <Feather name="rotate-ccw" size={12} color="#FFFFFF" />
              <Text style={styles.langPillText}>New Chat</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Status & Cached Data Banner */}
      <View style={[styles.statusStrip, !isOnline && styles.statusStripOffline]}>
        <Feather name={isOnline ? 'wifi' : 'wifi-off'} size={13} color={isOnline ? '#065F46' : '#92400E'} />
        <Text style={[styles.statusStripText, !isOnline && { color: '#92400E' }]}>
          {isOnline
            ? `Live GeoSense AI + Offline Pack v${KNOWLEDGE_PACK_VERSION}`
            : `Offline · Using Knowledge Pack v${KNOWLEDGE_PACK_VERSION}${
                dashboardBundle?.cachedAt
                  ? ` & cached data (${dashboardBundle.cachedAt.slice(0, 16).replace('T', ' ')})`
                  : ''
              }`}
        </Text>
      </View>

      {/* Privacy, Retention & Optional On-Device AI Drawer */}
      {privacyOpen && (
        <View style={styles.privacyCard}>
          <Text style={styles.privacyTitle}>Privacy & Conversation Retention</Text>
          <Text style={styles.privacyBody}>
            Conversations stay on this device in SQLite. Raw chats are never automatically used for AI training.
          </Text>
          <View style={styles.privacyActions}>
            <TouchableOpacity style={styles.privacyBtn} onPress={handleToggleConsent}>
              <Text style={styles.privacyBtnText}>
                History Save: {saveHistoryConsent ? 'ON' : 'OFF'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.privacyBtn, { borderColor: '#DC2626' }]} onPress={handleClearHistory}>
              <Text style={[styles.privacyBtnText, { color: '#DC2626' }]}>Delete History</Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.privacyTitle, { marginTop: 10 }]}>
            Optional On-Device Qwen2.5 Model ({installedModelId ? `${installedModelMb} MB used` : '0 MB used'})
          </Text>
          <Text style={styles.privacyBody}>
            {isLlamaNativeSupported()
              ? installedModelId
                ? `Active offline model: ${LOCAL_MODEL_CATALOG[installedModelId].name}`
                : 'Zero space used by default. Download only if you want local LLM phrasing offline:'
              : 'Native llama.rn engine requires a rebuilt Android dev build (npx expo run:android). Deterministic Knowledge Pack works offline with 0 MB.'}
          </Text>
          {modelDownloadPct !== null ? (
            <Text style={[styles.privacyBody, { color: '#00875A', fontWeight: '700', marginTop: 4 }]}>
              Downloading model... {modelDownloadPct}%
            </Text>
          ) : (
            <View style={[styles.privacyActions, { flexWrap: 'wrap' }]}>
              <TouchableOpacity
                style={styles.privacyBtn}
                onPress={async () => {
                  setModelDownloadPct(0);
                  try {
                    await downloadLocalModel('qwen2.5-0.5b', setModelDownloadPct);
                    const lm = await getInstalledLocalModel();
                    setInstalledModelId(lm.modelId);
                    setInstalledModelMb(Math.round(lm.sizeBytes / (1024 * 1024)));
                  } catch (err: any) {
                    Alert.alert('Download Failed', err?.message || 'Could not download Qwen2.5-0.5B.');
                  } finally {
                    setModelDownloadPct(null);
                  }
                }}>
                <Text style={styles.privacyBtnText}>Qwen2.5-0.5B (~400 MB)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.privacyBtn}
                onPress={async () => {
                  setModelDownloadPct(0);
                  try {
                    await downloadLocalModel('qwen2.5-1.5b', setModelDownloadPct);
                    const lm = await getInstalledLocalModel();
                    setInstalledModelId(lm.modelId);
                    setInstalledModelMb(Math.round(lm.sizeBytes / (1024 * 1024)));
                  } catch (err: any) {
                    Alert.alert('Download Failed', err?.message || 'Could not download Qwen2.5-1.5B.');
                  } finally {
                    setModelDownloadPct(null);
                  }
                }}>
                <Text style={styles.privacyBtnText}>Qwen2.5-1.5B (~1.0 GB)</Text>
              </TouchableOpacity>
              {installedModelId && (
                <TouchableOpacity
                  style={[styles.privacyBtn, { borderColor: '#DC2626' }]}
                  onPress={async () => {
                    await deleteAllLocalModels();
                    setInstalledModelId(null);
                    setInstalledModelMb(0);
                  }}>
                  <Text style={[styles.privacyBtnText, { color: '#DC2626' }]}>Delete Model (Free Space)</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      )}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Quick Emergency Chips */}
        <View style={styles.chipsBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 14, gap: 8 }}>
            {QUICK_CHIPS.map((chip) => (
              <TouchableOpacity
                key={chip}
                style={styles.chip}
                onPress={() => handleSend(chip)}
                activeOpacity={0.75}>
                <Text style={styles.chipText}>{chip}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {/* Chat Messages */}
        <ScrollView
          ref={scrollRef}
          style={styles.chatScroll}
          contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 20 }}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}>
          {messages.length > 0 && (
            <View style={styles.activeHeroCard}>
              <ChatbotHeroGraphic isOnline={isOnline} />
              <Text style={styles.activeHeroCaption}>
                GeoSense AI · {activeLang.nativeLabel} · {isOnline ? 'Live + Offline Ready' : 'Offline Mode'}
              </Text>
            </View>
          )}

          {messages.length === 0 && (
            <View style={styles.emptyCard}>
              <ChatbotHeroGraphic isOnline={isOnline} />
              <Text style={styles.emptyTitle}>Hi! I’m GeoSense AI</Text>
              <Text style={styles.emptySub}>
                Ask about landslides nearby, nearest verified shelters, what to do right now, or your current risk. Works offline in airplane mode.
              </Text>
              <View style={styles.emptyChipsWrap}>
                {QUICK_CHIPS.map((chip) => (
                  <TouchableOpacity
                    key={`empty_${chip}`}
                    style={styles.emptyActionBtn}
                    onPress={() => handleSend(chip)}
                    activeOpacity={0.75}>
                    <Feather name="zap" size={13} color="#00875A" />
                    <Text style={styles.emptyActionText}>{chip}</Text>
                    <Feather name="chevron-right" size={14} color="#94A3B8" />
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {messages.map((m) => {
            const msgTime = formatMessageTime(m.createdAt);
            if (m.sender === 'user') {
              return (
                <View key={m.id} style={styles.userRow}>
                  <View style={styles.userBubble}>
                    <Text style={styles.userBubbleText}>{m.text}</Text>
                    <View style={styles.userMetaRow}>
                      {msgTime ? <Text style={styles.userTimeText}>{msgTime}</Text> : null}
                      <Ionicons name="checkmark-done" size={13} color="#A7F3D0" />
                    </View>
                  </View>
                </View>
              );
            }

            const fbDone = feedbackSentIds[m.id];
            return (
              <View key={m.id} style={styles.assistantRow}>
                <View style={styles.assistantAvatarCol}>
                  <ChatbotAvatar size={30} isOnline={isOnline} showStatusDot={false} />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.assistantSenderRow}>
                    <Text style={styles.assistantSenderName}>GeoSense AI</Text>
                    {msgTime ? <Text style={styles.assistantTimeText}>{msgTime}</Text> : null}
                  </View>
                  <View style={[styles.assistantCard, m.isUrgent && styles.assistantCardUrgent]}>
                {/* Badges */}
                <View style={styles.badgeRow}>
                  <View style={[styles.badge, m.isUrgent ? styles.badgeUrgent : styles.badgeNormal]}>
                    <Text style={[styles.badgeText, m.isUrgent ? { color: '#991B1B' } : { color: '#065F46' }]}>
                      {m.isUrgent ? 'IMMEDIATE SAFETY' : m.intent.replace(/_/g, ' ')}
                    </Text>
                  </View>
                  <View style={styles.badgeMeta}>
                    <Text style={styles.badgeMetaText}>
                      {m.dataStatus.toUpperCase()} · {m.language.toUpperCase()}
                    </Text>
                  </View>
                </View>

                <Text style={styles.cardTitle}>{m.title}</Text>
                <Text style={styles.cardSummary}>{m.summary}</Text>

                {/* Numbered Safety Steps */}
                <View style={styles.stepsBox}>
                  {m.steps.map((step, i) => (
                    <Text key={i} style={styles.stepLine}>
                      {i + 1}. {step}
                    </Text>
                  ))}
                </View>

                {/* Risk Snapshot if available */}
                {m.riskSummary && (
                  <View style={styles.infoBox}>
                    <Text style={styles.infoBoxTitle}>
                      Risk Index ({m.riskSummary.isCached ? 'Cached' : 'Live'}): {Math.round(m.riskSummary.score ?? 0)}/100 · {m.riskSummary.category}
                    </Text>
                    <RiskGaugeBar score={m.riskSummary.score ?? 0} />
                    {m.riskSummary.timestamp && (
                      <Text style={styles.infoBoxSub}>Updated: {m.riskSummary.timestamp.slice(0, 16).replace('T', ' ')}</Text>
                    )}
                  </View>
                )}

                {/* Verified / Cached Resources */}
                {m.resources.length > 0 && (
                  <View style={{ marginTop: 8, gap: 6 }}>
                    <Text style={styles.subSectionTitle}>
                      Nearby Facilities ({m.dataStatus === 'live' ? 'Live Verified' : 'Cached'})
                    </Text>
                    {m.resources.map((r) => (
                      <View key={r.id} style={styles.resRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.resName}>{r.name}</Text>
                          <Text style={styles.resMeta}>
                            {r.type}
                            {r.distanceKm !== undefined ? ` · ${r.distanceKm.toFixed(1)} km` : ''} · {r.verificationStatus} ({r.availabilityStatus})
                          </Text>
                        </View>
                        <TouchableOpacity style={styles.mapActionBtn} onPress={() => navigate('resources')}>
                          <Text style={styles.mapActionText}>View</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}

                {/* Warnings / Uncertainty */}
                {m.warnings.map((w, idx) => (
                  <Text key={idx} style={styles.warningText}>
                    ⚠ {w}
                  </Text>
                ))}

                <Text style={styles.metaFooter}>
                  Source: {m.sourceLabel} · Reviewed: {m.reviewDate}
                </Text>

                {/* Feedback & Voice Playback Row */}
                <View style={styles.feedbackRow}>
                  <TouchableOpacity
                    style={[styles.speakBtn, speakingMsgId === m.id && styles.speakBtnActive]}
                    onPress={() => speakAssistantMsg(m)}>
                    <Feather
                      name={speakingMsgId === m.id ? 'square' : 'volume-2'}
                      size={13}
                      color={speakingMsgId === m.id ? '#FFFFFF' : '#065F46'}
                    />
                    <Text
                      style={[
                        styles.speakBtnText,
                        speakingMsgId === m.id && { color: '#FFFFFF' },
                      ]}>
                      {speakingMsgId === m.id ? 'Stop' : 'Listen'}
                    </Text>
                  </TouchableOpacity>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text style={styles.feedbackPrompt}>
                      {fbDone ? `Saved (${fbDone})` : 'Helpful?'}
                    </Text>
                    {!fbDone && (
                      <View style={{ flexDirection: 'row', gap: 10 }}>
                        <TouchableOpacity onPress={() => handleFeedback(m, 'helpful')}>
                          <Feather name="thumbs-up" size={16} color="#00875A" />
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => handleFeedback(m, 'not_helpful', 'unanswered')}>
                          <Feather name="thumbs-down" size={16} color="#64748B" />
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                </View>
                  </View>
                </View>
              </View>
            );
          })}

          {sending && <TypingIndicatorBubble isOnline={isOnline} />}
        </ScrollView>

        {/* Voice Listening / Status Strip */}
        {(isListening || voiceStatusNote) && (
          <View style={[styles.listeningBar, isListening ? styles.listeningBarActive : styles.listeningBarWarn]}>
            <Feather
              name={isListening ? 'mic' : 'info'}
              size={14}
              color={isListening ? '#065F46' : '#92400E'}
            />
            <Text style={[styles.listeningBarText, !isListening && { color: '#92400E' }]}>
              {isListening
                ? `Listening in ${activeLang.nativeLabel} (${isOnline ? 'Live' : 'Offline On-Device'})...`
                : voiceStatusNote}
            </Text>
            {isListening && (
              <TouchableOpacity onPress={toggleVoiceInput} style={styles.stopListenPill}>
                <Text style={styles.stopListenText}>Stop</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Persistent Input Bar */}
        <View style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <TouchableOpacity
            style={[styles.micBtn, isListening && styles.micBtnActive]}
            onPress={toggleVoiceInput}
            disabled={sending}
            accessibilityLabel="Voice input">
            <Feather name={isListening ? 'mic-off' : 'mic'} size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder={isListening ? 'Listening...' : `Ask or speak in ${activeLang.label}...`}
            placeholderTextColor="#94A3B8"
            style={styles.textInput}
            onSubmitEditing={() => handleSend()}
            returnKeyType="send"
          />
          <TouchableOpacity style={styles.sendBtn} onPress={() => handleSend()} disabled={sending}>
            <Feather name="send" size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      <LanguagePickerModal visible={langModalOpen} onClose={() => setLangModalOpen(false)} />
      <EmergencyContactsModal visible={contactsModalOpen} onClose={() => setContactsModalOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#0D5C3A' },
  headerContainer: {
    backgroundColor: '#0D5C3A',
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
  },
  headerControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 4,
  },
  iconBtn: { padding: 6 },
  headerTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  headerSub: { color: '#A7F3D0', fontSize: 11.5, marginTop: 1 },
  activeHeroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingBottom: 10,
    overflow: 'hidden',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 4,
  },
  activeHeroCaption: {
    fontSize: 11,
    fontWeight: '600',
    color: '#065F46',
  },
  langPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 10,
  },
  voicePillActive: {
    backgroundColor: '#059669',
  },
  langPillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  call112Btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DC2626',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  call112Text: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  statusStripOffline: { backgroundColor: '#FEF3C7' },
  statusStripText: { fontSize: 11, fontWeight: '600', color: '#065F46', flex: 1 },
  privacyCard: {
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  privacyTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  privacyBody: { fontSize: 11, color: '#475569', marginTop: 2 },
  privacyActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  privacyBtn: {
    borderWidth: 1,
    borderColor: '#00875A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  privacyBtnText: { fontSize: 11, fontWeight: '700', color: '#00875A' },
  chipsBar: { backgroundColor: '#F8FAFC', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  chip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipText: { fontSize: 12, fontWeight: '600', color: '#0F172A' },
  chatScroll: { flex: 1, backgroundColor: '#F8FAFC' },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', textAlign: 'center' },
  emptySub: { fontSize: 12.5, color: '#475569', textAlign: 'center', lineHeight: 18 },
  emptyChipsWrap: {
    width: '100%',
    gap: 8,
    marginTop: 4,
  },
  emptyActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  emptyActionText: { fontSize: 13, fontWeight: '600', color: '#0F172A', flex: 1 },
  userRow: {
    alignItems: 'flex-end',
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: '#00875A',
    borderRadius: 16,
    borderBottomRightRadius: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxWidth: '82%',
  },
  userBubbleText: { color: '#FFFFFF', fontSize: 14, fontWeight: '500' },
  userMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    marginTop: 4,
  },
  userTimeText: {
    color: '#A7F3D0',
    fontSize: 10,
    fontWeight: '600',
  },
  assistantRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  assistantAvatarCol: {
    paddingTop: 2,
  },
  assistantSenderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
    paddingLeft: 2,
  },
  assistantSenderName: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  assistantTimeText: {
    fontSize: 10,
    color: '#94A3B8',
    fontWeight: '500',
  },
  assistantCard: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderTopLeftRadius: 4,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    width: '100%',
  },
  assistantCardUrgent: { borderColor: '#FCA5A5', borderWidth: 1.5 },
  badgeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  badgeUrgent: { backgroundColor: '#FEE2E2' },
  badgeNormal: { backgroundColor: '#DCFCE7' },
  badgeText: { fontSize: 10, fontWeight: '800' },
  badgeMeta: { backgroundColor: '#F1F5F9', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  badgeMetaText: { fontSize: 10, fontWeight: '700', color: '#475569' },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  cardSummary: { fontSize: 13, color: '#334155', marginTop: 4, lineHeight: 19 },
  stepsBox: { marginTop: 8, backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, gap: 5 },
  stepLine: { fontSize: 12.5, color: '#0F172A', lineHeight: 18 },
  infoBox: { marginTop: 8, backgroundColor: '#EFF6FF', borderRadius: 8, padding: 8 },
  infoBoxTitle: { fontSize: 12, fontWeight: '700', color: '#1E3A8A' },
  infoBoxSub: { fontSize: 11, color: '#475569', marginTop: 2 },
  subSectionTitle: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  resRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  resName: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  resMeta: { fontSize: 11, color: '#475569' },
  mapActionBtn: { backgroundColor: '#00875A', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  mapActionText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  warningText: { fontSize: 11, color: '#B45309', marginTop: 6, lineHeight: 16 },
  metaFooter: { fontSize: 10, color: '#64748B', marginTop: 8 },
  feedbackRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  feedbackPrompt: { fontSize: 11, color: '#64748B' },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  textInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0F172A',
  },
  sendBtn: {
    backgroundColor: '#00875A',
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBtn: {
    backgroundColor: '#0F172A',
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBtnActive: {
    backgroundColor: '#DC2626',
  },
  listeningBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  listeningBarActive: {
    backgroundColor: '#ECFDF5',
  },
  listeningBarWarn: {
    backgroundColor: '#FEF3C7',
  },
  listeningBarText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#065F46',
  },
  stopListenPill: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  stopListenText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  speakBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  speakBtnActive: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  speakBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
});
