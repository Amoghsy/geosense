import { AppLanguage } from './i18n';

export type EmergencyIntent =
  | 'ACTIVE_LANDSLIDE'
  | 'TRAPPED_INJURED'
  | 'EVACUATION_GUIDANCE'
  | 'FIND_SHELTER'
  | 'ROAD_SAFETY'
  | 'CURRENT_RISK'
  | 'REPORT_INCIDENT'
  | 'EMERGENCY_CONTACTS'
  | 'PREPAREDNESS'
  | 'UNKNOWN';

export interface KnowledgeEntry {
  entryId: string;
  version: string;
  language: AppLanguage;
  intent: EmergencyIntent;
  title: string;
  steps: string[];
  source: string;
  reviewedBy: string;
  reviewDate: string;
}

export const KNOWLEDGE_PACK_VERSION = '1.0.0';
export const KNOWLEDGE_PACK_SOURCE = 'NDMA / SDMA Landslide Safety Guidelines';
export const KNOWLEDGE_PACK_REVIEW_DATE = '2026-12-01';

export const BUNDLED_KNOWLEDGE_ENTRIES: KnowledgeEntry[] = [
  // ---- ENGLISH (Validated Baseline) ----
  {
    entryId: 'kp_en_active',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'ACTIVE_LANDSLIDE',
    title: 'Active Landslide Nearby — Immediate Safety Steps',
    steps: [
      'Move immediately away from steep slopes, valleys, stream channels, and debris paths to stable high ground.',
      'Do not cross flowing mud, flooded roads, or cracked bridges.',
      'Alert family and neighbors nearby if it is safe to do so.',
      'Call 112 (National Emergency) or 1070 (SDMA) when safe and follow official evacuation orders.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_en_trapped',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'TRAPPED_INJURED',
    title: 'Trapped or Injured — Immediate Survival Actions',
    steps: [
      'Protect your head and chest; curl into a compact position if debris is moving and cover your mouth/nose from dust.',
      'Conserve phone battery (dim screen, enable battery saver) and call 112 or 108 if network is available.',
      'Tap on pipes, metal, or rocks in regular intervals rather than shouting continuously so rescuers can hear you.',
      'Do not light matches or flames due to possible gas leaks or downed electrical lines.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_en_evac',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'EVACUATION_GUIDANCE',
    title: 'Evacuation & Safe Movement Guidance',
    steps: [
      'Follow official SDMA / DDMA evacuation instructions immediately.',
      'Take only essential items (ID, medicines, water, torch, charged phone/powerbank).',
      'Assist children, older adults, and persons with mobility limitations.',
      'Stay clear of downed power lines, leaning poles, and unstable embankments.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_en_shelter',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'FIND_SHELTER',
    title: 'Finding a Verified Safe Shelter',
    steps: [
      'Prefer authority-verified shelters or relief centres outside active slope/debris zones.',
      'Check road accessibility before moving — never enter an active landslide corridor to reach a closer building.',
      'If no verified shelter status is available offline, move to stable high ground and contact 112 or local authorities.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_en_road',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'ROAD_SAFETY',
    title: 'Road Closure & Route Safety',
    steps: [
      'GeoSense cannot guarantee that any road or bridge is safe without live official verification.',
      'Avoid driving or walking across mudflows, fallen boulders, sunken pavement, or cracked culverts.',
      'Report road blockages in GeoSense once you are in a safe location.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_en_risk',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'CURRENT_RISK',
    title: 'Understanding Your Current Landslide Risk',
    steps: [
      'The GeoSense Risk Index (0–100) combines terrain susceptibility, observed & forecast rainfall, soil moisture, and satellite evidence.',
      'It is a rule-derived heuristic advisory index, not a calibrated probability.',
      'Watch for local warning signs: fresh cracks, bulging slopes, leaning trees, or sudden muddy spring water.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_en_report',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'REPORT_INCIDENT',
    title: 'Reporting a Landslide or Hazard Safely',
    steps: [
      'Move to a safe distance before taking photos or filling out a report.',
      'Use "Report Incident" on the Home screen — if offline, it saves locally in SQLite and syncs automatically later.',
      'For immediate life-threatening emergencies, call 112 first; app reports are not an emergency dispatch.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_en_contacts',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'EMERGENCY_CONTACTS',
    title: 'Verified Emergency Helplines',
    steps: [
      '112 — National Emergency Response (Police / Fire / Medical)',
      '1070 — SDMA State Disaster Management Helpline',
      '1077 — DDMA District Disaster Control Room',
      '108 — Emergency Ambulance Service',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_en_prep',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'en',
    intent: 'PREPAREDNESS',
    title: 'Preparedness & Post-Landslide Precautions',
    steps: [
      'Prepare a go-bag: drinking water, dry food, first-aid kit, torch, whistle, powerbank, and key documents.',
      'Save offline maps and family emergency contacts in GeoSense before heavy monsoon rain.',
      'After a landslide, stay away from the slide area — secondary slides can occur hours or days later.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },

  // ---- HINDI (Validated) ----
  {
    entryId: 'kp_hi_active',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'hi',
    intent: 'ACTIVE_LANDSLIDE',
    title: 'आसपास भूस्खलन — तत्काल सुरक्षा कदम',
    steps: [
      'तुरंत खड़ी ढलानों, नालों और मलबे के रास्ते से दूर सुरक्षित ऊँची और स्थिर जगह पर जाएँ।',
      'बहते कीचड़, जलमग्न सड़कों या टूटे पुलों को पार न करें।',
      'सुरक्षित होने पर परिवार और पड़ोसियों को सतर्क करें।',
      '112 (आपातकालीन) या 1070 (SDMA) पर कॉल करें और आधिकारिक निकासी निर्देशों का पालन करें।',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_hi_trapped',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'hi',
    intent: 'TRAPPED_INJURED',
    title: 'फँसने या घायल होने पर — जीवन रक्षा कदम',
    steps: [
      'अपने सिर और सीने की रक्षा करें; धूल से बचने के लिए मुँह और नाक को कपड़े से ढकें।',
      'फ़ोन की बैटरी बचाएँ (स्क्रीन की चमक कम करें) और नेटवर्क होने पर 112 या 108 पर कॉल करें।',
      'लगातार चिल्लाने के बजाय पाइप, धातु या पत्थर पर रुक-रुक कर थपथपाएँ ताकि बचाव दल आपकी आवाज़ सुन सकें।',
      'माचिस या मोमबत्ती न जलाएँ — गैस रिसाव या टूटे बिजली के तार हो सकते हैं।',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_hi_shelter',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'hi',
    intent: 'FIND_SHELTER',
    title: 'सुरक्षित आश्रय खोजें',
    steps: [
      'अधिकृत और सत्यापित आश्रयों को प्राथमिकता दें जो ढलान या मलबे के क्षेत्र से बाहर हों।',
      'निकलने से पहले सड़क की सुरक्षा जांचें — केवल दूरी के आधार पर खतरनाक रास्ते से न जाएँ।',
      'यदि ऑफ़लाइन स्थिति की पुष्टि न हो, तो सुरक्षित ऊँची जगह पर रहें और 112 पर संपर्क करें।',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },

  // ---- KANNADA (Validated) ----
  {
    entryId: 'kp_kn_active',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'kn',
    intent: 'ACTIVE_LANDSLIDE',
    title: 'ಹತ್ತಿರದಲ್ಲಿ ಭೂಕುಸಿತ — ತಕ್ಷಣದ ಸುರಕ್ಷತಾ ಕ್ರಮಗಳು',
    steps: [
      'ತಕ್ಷಣವೇ ಕಡಿದಾದ ಇಳಿಜಾರುಗಳು, ಹಳ್ಳಗಳು ಮತ್ತು ಮಣ್ಣು ಕುಸಿತದ ದಾರಿಯಿಂದ ದೂರ ಸುರಕ್ಷಿತ ಎತ್ತರದ ಸ್ಥಳಕ್ಕೆ ತೆರಳಿ.',
      'ಹರಿಯುವ ಕೆಸರು, ಜಲಾವೃತ ರಸ್ತೆಗಳು ಅಥವಾ ಬಿರುಕು ಬಿಟ್ಟ ಸೇತುವೆಗಳನ್ನು ದಾಟಬೇಡಿ.',
      'ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಕುಟುಂಬದವರು ಮತ್ತು ನೆರೆಹೊರೆಯವರಿಗೆ ಎಚ್ಚರಿಕೆ ನೀಡಿ.',
      'ಸಾಧ್ಯವಾದಾಗ 112 ಅಥವಾ 1070 ಗೆ ಕರೆ ಮಾಡಿ ಮತ್ತು ಅಧಿಕೃತ ಸ್ಥಳಾಂತರ ಆದೇಶಗಳನ್ನು ಪಾಲಿಸಿ.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
  {
    entryId: 'kp_kn_trapped',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'kn',
    intent: 'TRAPPED_INJURED',
    title: 'ಸಿಲುಕಿಕೊಂಡಿದ್ದರೆ ಅಥವಾ ಗಾಯಗೊಂಡಿದ್ದರೆ — ರಕ್ಷಣಾ ಕ್ರಮಗಳು',
    steps: [
      'ನಿಮ್ಮ ತಲೆ ಮತ್ತು ಎದೆಯನ್ನು ರಕ್ಷಿಸಿ; ಧೂಳಿನಿಂದ ಬಾಯಿ ಮತ್ತು ಮೂಗನ್ನು ಮುಚ್ಚಿಕೊಳ್ಳಿ.',
      'ಫೋನ್ ಬ್ಯಾಟರಿ ಉಳಿಸಿ ಮತ್ತು ನೆಟ್‌ವರ್ಕ್ ಇದ್ದರೆ 112 ಅಥವಾ 108 ಗೆ ಕರೆ ಮಾಡಿ.',
      'ನಿರಂತರವಾಗಿ ಕೂಗುವ ಬದಲು ಪೈಪ್ ಅಥವಾ ಕಲ್ಲಿನ ಮೇಲೆ ನಿಯಮಿತವಾಗಿ ಬಡಿಯಿರಿ.',
      'ಬೆಂಕಿ ಅಥವಾ ಬೆಂಕಿಕಡ್ಡಿ ಹಚ್ಚಬೇಡಿ.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },

  // ---- ASSAMESE (Validated Core) ----
  {
    entryId: 'kp_as_active',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'as',
    intent: 'ACTIVE_LANDSLIDE',
    title: 'ওচৰত ভূমিস্খলন — জৰুৰী সুৰক্ষা ব্যৱস্থা',
    steps: [
      'তৎক্ষণাত থিয় পাহাৰ, নলা আৰু মাটি খহা পথৰ পৰা আঁতৰি নিৰাপদ ওখ ঠাইলৈ যাওক।',
      'বোকা-পানী বা ফটা দলং পাৰ নহ’ব।',
      'নিৰাপদ হ’লে পৰিয়াল আৰু ওচৰ-চুবুৰীয়াক সতৰ্ক কৰক।',
      'সুবিধা হ’লে 112 বা 1070 নম্বৰত ফোন কৰক আৰু চৰকাৰী নিৰ্দেশ মানি চলক।',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },

  // ---- KHASI (Validated Core) ----
  {
    entryId: 'kp_kha_active',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'kha',
    intent: 'ACTIVE_LANDSLIDE',
    title: 'Ka Jingtwait Khyndew Hajan — Ki Jingiada Ba Kyrkieh',
    steps: [
      'Kynriah mardor na ki jaka ba rben, ki wah, bad ki lynti ba tuid ka ktieh sha ka jaka ba shngain bad kaba jrong.',
      'Wat jam ia ki lynti ba shlei um lane ki jingkieng ba la pait.',
      'Pyntip ia ki bahaiing bad ki marjan lada phi la shngain.',
      'Phone ia 112 lane 1070 haba don network bad bud ia ki hukum sorkar.',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },

  // ---- NEPALI (Validated Core) ----
  {
    entryId: 'kp_ne_active',
    version: KNOWLEDGE_PACK_VERSION,
    language: 'ne',
    intent: 'ACTIVE_LANDSLIDE',
    title: 'नजिकै पहिरो — तत्काल सुरक्षा कदमहरू',
    steps: [
      'तुरुन्तै भिरालो जमिन, खोल्सा र पहिरो बग्ने बाटोबाट टाढा सुरक्षित अग्लो स्थानमा जानुहोस्।',
      'बगिरहेको हिलो, डुबान भएको सडक वा चर्किएको पुल नकाट्नुहोस्।',
      'सुरक्षित भएपछि परिवार र छिमेकीलाई सतर्क गराउनुहोस्।',
      'सकिएमा ११२ (112) वा १०७० (1070) मा फोन गर्नुहोस् र आधिकारिक निर्देशन पालना गर्नुहोस्।',
    ],
    source: KNOWLEDGE_PACK_SOURCE,
    reviewedBy: 'GeoSense Disaster Management Board',
    reviewDate: KNOWLEDGE_PACK_REVIEW_DATE,
  },
];

export function lookupKnowledgeEntry(
  intent: EmergencyIntent,
  language: AppLanguage,
  extraEntries: KnowledgeEntry[] = []
): { entry: KnowledgeEntry; isFallbackToEnglish: boolean } {
  const all = [...extraEntries, ...BUNDLED_KNOWLEDGE_ENTRIES];
  const exact = all.find((e) => e.language === language && e.intent === intent);
  if (exact) {
    return { entry: exact, isFallbackToEnglish: false };
  }
  const enMatch =
    all.find((e) => e.language === 'en' && e.intent === intent) ||
    BUNDLED_KNOWLEDGE_ENTRIES.find((e) => e.intent === 'PREPAREDNESS')!;
  return { entry: enMatch, isFallbackToEnglish: language !== 'en' };
}
