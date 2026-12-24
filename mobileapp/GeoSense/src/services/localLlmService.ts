import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { AppLanguage } from './i18n';

export type LocalModelId = 'qwen2.5-0.5b' | 'qwen2.5-1.5b';

export interface LocalModelSpec {
  id: LocalModelId;
  name: string;
  approxSizeLabel: string;
  minRamGb: number;
  filename: string;
  downloadUrl: string;
  license: string;
}

export const LOCAL_MODEL_CATALOG: Record<LocalModelId, LocalModelSpec> = {
  'qwen2.5-0.5b': {
    id: 'qwen2.5-0.5b',
    name: 'Qwen2.5-0.5B-Instruct (Q4_K_M)',
    approxSizeLabel: '~400 MB',
    minRamGb: 1.5,
    filename: 'qwen2.5-0.5b-instruct-q4_k_m.gguf',
    downloadUrl:
      'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf',
    license: 'Apache-2.0',
  },
  'qwen2.5-1.5b': {
    id: 'qwen2.5-1.5b',
    name: 'Qwen2.5-1.5B-Instruct (Q4_K_M)',
    approxSizeLabel: '~1.0 GB',
    minRamGb: 2.5,
    filename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    downloadUrl:
      'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    license: 'Apache-2.0',
  },
};

const MODELS_DIR = `${FileSystem.documentDirectory || ''}geosense_models/`;

let activeContext: any = null;
let activeModelId: LocalModelId | null = null;
let activeDownloadResumable: FileSystem.DownloadResumable | null = null;

function tryLoadLlamaRn(): any | null {
  if (Platform.OS === 'web') return null;
  try {
    // Dynamic require so Expo Go / web / tests without native C++ binding still run cleanly
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('llama.rn');
  } catch {
    return null;
  }
}

export function isLlamaNativeSupported(): boolean {
  const mod = tryLoadLlamaRn();
  return Boolean(mod && typeof mod.initLlama === 'function');
}

export async function getInstalledLocalModel(): Promise<{
  installed: boolean;
  modelId: LocalModelId | null;
  sizeBytes: number;
  path: string | null;
}> {
  if (Platform.OS === 'web' || !FileSystem.documentDirectory) {
    return { installed: false, modelId: null, sizeBytes: 0, path: null };
  }
  for (const id of Object.keys(LOCAL_MODEL_CATALOG) as LocalModelId[]) {
    const spec = LOCAL_MODEL_CATALOG[id];
    const path = `${MODELS_DIR}${spec.filename}`;
    try {
      const info = await FileSystem.getInfoAsync(path);
      if (info.exists && typeof (info as any).size === 'number' && (info as any).size > 10_000_000) {
        return { installed: true, modelId: id, sizeBytes: (info as any).size, path };
      }
    } catch {
      // ignore
    }
  }
  return { installed: false, modelId: null, sizeBytes: 0, path: null };
}

export async function downloadLocalModel(
  modelId: LocalModelId,
  onProgress?: (pct: number) => void
): Promise<string> {
  if (Platform.OS === 'web' || !FileSystem.documentDirectory) {
    throw new Error('On-device GGUF download is only supported on Android/iOS native builds.');
  }
  const spec = LOCAL_MODEL_CATALOG[modelId];
  await FileSystem.makeDirectoryAsync(MODELS_DIR, { intermediates: true });

  // Remove any previously downloaded model so at most one occupies space
  await deleteAllLocalModels();

  const targetPath = `${MODELS_DIR}${spec.filename}`;
  activeDownloadResumable = FileSystem.createDownloadResumable(
    spec.downloadUrl,
    targetPath,
    {},
    (progress) => {
      if (onProgress && progress.totalBytesExpectedToWrite > 0) {
        const pct = Math.min(
          100,
          Math.round((progress.totalBytesWritten / progress.totalBytesExpectedToWrite) * 100)
        );
        onProgress(pct);
      }
    }
  );

  const res = await activeDownloadResumable.downloadAsync();
  activeDownloadResumable = null;
  if (!res || !res.uri) {
    throw new Error('Model download did not complete.');
  }
  return res.uri;
}

export async function cancelLocalModelDownload(): Promise<void> {
  if (activeDownloadResumable) {
    try {
      await activeDownloadResumable.pauseAsync();
    } catch {
      // ignore
    }
    activeDownloadResumable = null;
  }
}

export async function deleteAllLocalModels(): Promise<void> {
  if (activeContext && typeof activeContext.release === 'function') {
    try {
      await activeContext.release();
    } catch {
      // ignore
    }
  }
  activeContext = null;
  activeModelId = null;

  if (Platform.OS === 'web' || !FileSystem.documentDirectory) return;
  try {
    const info = await FileSystem.getInfoAsync(MODELS_DIR);
    if (info.exists) {
      await FileSystem.deleteAsync(MODELS_DIR, { idempotent: true });
    }
  } catch {
    // ignore
  }
}

async function ensureModelLoaded(): Promise<{ ctx: any; modelId: LocalModelId } | null> {
  const llama = tryLoadLlamaRn();
  if (!llama || typeof llama.initLlama !== 'function') return null;

  const installed = await getInstalledLocalModel();
  if (!installed.installed || !installed.modelId || !installed.path) return null;

  if (activeContext && activeModelId === installed.modelId) {
    return { ctx: activeContext, modelId: installed.modelId };
  }

  if (activeContext && typeof activeContext.release === 'function') {
    await activeContext.release().catch(() => {});
    activeContext = null;
    activeModelId = null;
  }

  const ctx = await llama.initLlama({
    model: installed.path,
    use_mlock: false,
    n_ctx: 1024,
    n_threads: 4,
  });
  activeContext = ctx;
  activeModelId = installed.modelId;
  return { ctx, modelId: installed.modelId };
}

export async function generateGroundedLocalSummary(params: {
  query: string;
  language: AppLanguage;
  locationName: string;
  groundedFacts: string;
}): Promise<{ text: string; modelName: string } | null> {
  try {
    const loaded = await ensureModelLoaded();
    if (!loaded) return null;

    const { ctx, modelId } = loaded;
    const spec = LOCAL_MODEL_CATALOG[modelId];
    const prompt =
      `<|im_start|>system\n` +
      `You are GeoSense Citizen Emergency Assistant. Summarize ONLY the verified facts below in 2-3 short, calm sentences in language '${params.language}'. ` +
      `NEVER invent phone numbers, shelters, or routes not listed in the facts.\n<|im_end|>\n` +
      `<|im_start|>user\nLocation: ${params.locationName}\nQuestion: ${params.query}\nVerified Facts:\n${params.groundedFacts}\n<|im_end|>\n` +
      `<|im_start|>assistant\n`;

    const completionPromise = ctx.completion({
      prompt,
      n_predict: 140,
      temperature: 0.2,
      stop: ['<|im_end|>', '</s>'],
    });

    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000));
    const result: any = await Promise.race([completionPromise, timeoutPromise]);
    const text = result && typeof result.text === 'string' ? result.text.trim() : '';
    if (!text) return null;
    return { text, modelName: spec.name };
  } catch {
    return null;
  }
}
