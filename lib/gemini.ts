/**
 * Centralized AI Configuration & Multi-Provider Execution (Gemini + Free Groq)
 */
export const ACTIVE_GEMINI_API_KEY =
  process.env.GROQ_API_KEY ||
  process.env.GEMINI_API_KEY ||
  process.env.GOOGLE_API_KEY ||
  process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
  "";

export function resolveGeminiKey(clientProvidedKey?: string | null): string {
  if (clientProvidedKey) {
    const trimmed = clientProvidedKey.trim();
    // Discard deleted project key that ended with 8GAcA
    if (trimmed.endsWith("8GAcA")) {
      return ACTIVE_GEMINI_API_KEY;
    }
    if (trimmed.length > 15) {
      return trimmed;
    }
  }
  return ACTIVE_GEMINI_API_KEY;
}

export interface GeminiResponseData {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: { message?: string };
}

export interface GeminiExecutionResult {
  ok: boolean;
  status: number;
  text: string;
  data?: GeminiResponseData;
}

// In-memory 10-minute model cache eliminates redundant model-discovery network hops under high load
let cachedModels: string[] = [];
let cachedModelsAt = 0;
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

interface GeminiInputPayload {
  contents?: Array<{
    role?: string;
    parts?: Array<{
      text?: string;
      inline_data?: { mime_type?: string; data?: string };
    }>;
  }>;
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
    response_mime_type?: string;
    responseMimeType?: string;
  };
}

async function executeGroqFromGeminiPayload(
  apiKey: string,
  payload: unknown
): Promise<GeminiExecutionResult> {
  const typed = (payload || {}) as GeminiInputPayload;
  let hasImages = false;

  const messages = (typed.contents || []).map((c) => {
    const role = c.role === "model" ? "assistant" : "user";
    const parts = c.parts || [];
    const contentItems: Array<
      { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
    > = [];

    for (const p of parts) {
      if (p.text) contentItems.push({ type: "text", text: p.text });
      if (p.inline_data?.data) {
        hasImages = true;
        const mime = p.inline_data.mime_type || "image/jpeg";
        contentItems.push({
          type: "image_url",
          image_url: { url: `data:${mime};base64,${p.inline_data.data}` },
        });
      }
    }

    if (contentItems.length === 1 && contentItems[0].type === "text") {
      return { role, content: contentItems[0].text };
    }
    return { role, content: contentItems };
  });

  let groqModels: string[] = hasImages
    ? [
        "meta-llama/llama-4-scout-17b-16e-instruct",
        "meta-llama/llama-4-maverick-17b-128e-instruct",
      ]
    : [
        "llama-3.1-8b-instant",
        "openai/gpt-oss-120b",
        "meta-llama/llama-4-scout-17b-16e-instruct",
        "llama-3.3-70b-versatile",
      ];

  try {
    const listRes = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${apiKey.trim()}` },
      signal: AbortSignal.timeout(5000),
    });
    if (listRes.ok) {
      const listJson = (await listRes.json()) as {
        data?: Array<{ id?: string; active?: boolean }>;
      };
      const live = (listJson.data || [])
        .filter((m) => m.id && m.active !== false)
        .map((m) => String(m.id))
        .filter(
          (id) => !/whisper|guard|tts|playai|orpheus|embed|safeguard|prompt-guard/i.test(id)
        );
      if (hasImages) {
        const visionLive = live.filter((id) => /vision|llama-4|scout|maverick/i.test(id));
        if (visionLive.length > 0) groqModels = visionLive;
      } else if (live.length > 0) {
        groqModels = live;
      }
    }
  } catch {}

  let lastStatus = 500;
  let lastErrorText = "";

  for (const model of groqModels) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: typed.generationConfig?.temperature ?? 0.3,
          ...(typed.generationConfig?.maxOutputTokens
            ? { max_tokens: typed.generationConfig.maxOutputTokens }
            : {}),
        }),
        signal: AbortSignal.timeout(15000),
      });

      lastStatus = res.status;
      const raw = await res.text();
      if (res.ok) {
        const parsed = JSON.parse(raw) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = parsed?.choices?.[0]?.message?.content || "";
        return {
          ok: true,
          status: 200,
          text,
          data: {
            candidates: [{ content: { parts: [{ text }] } }],
          },
        };
      }
      lastErrorText = raw;
      if (res.status === 401 || res.status === 403 || res.status === 429) break;
    } catch (e: unknown) {
      lastErrorText = (e as Error).message || "Groq network request failed";
    }
  }

  return { ok: false, status: lastStatus, text: lastErrorText };
}

/**
 * Dynamically queries Google's active model catalog (cached 10m) or executes via Groq
 * when a gsk_... key is provided, with automated model failover & timeouts.
 */
export async function executeGeminiGenerateContent(
  apiKey: string,
  payload: unknown
): Promise<GeminiExecutionResult> {
  const cleanKey = (apiKey || "").trim();
  if (cleanKey.startsWith("gsk_")) {
    return executeGroqFromGeminiPayload(cleanKey, payload);
  }
  if (!cleanKey) {
    return { ok: false, status: 401, text: "Missing AI API key" };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-goog-api-key": cleanKey,
  };

  // 1. Discover active models dynamically from Google (cached 10 minutes)
  let activeModels: string[] = cachedModels;
  if (activeModels.length === 0 || Date.now() - cachedModelsAt > MODEL_CACHE_TTL_MS) {
    try {
      const listRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
        { headers, signal: AbortSignal.timeout(5000) }
      );
      if (listRes.ok) {
        const listData = await listRes.json();
        if (Array.isArray(listData?.models)) {
          activeModels = listData.models
            .filter((m: { supportedGenerationMethods?: string[] }) =>
              m.supportedGenerationMethods?.includes("generateContent")
            )
            .map((m: { name: string }) => m.name.replace(/^models\//, ""));
          cachedModels = activeModels;
          cachedModelsAt = Date.now();
        }
      }
    } catch {}
  }

  // 2. Candidate priority list (filtering out retired models like gemini-2.0-flash)
  const priorityList = [
    ...activeModels.filter((m) => m.includes("flash") && !m.includes("2.0")),
    ...activeModels,
    "gemini-1.5-flash",
    "gemini-1.5-pro",
    "gemini-2.5-flash",
    "gemini-1.5-flash-latest",
    "gemini-2.5-pro",
    "gemini-1.5-pro-latest",
    "gemini-2.0-flash-exp",
  ].filter((m) => m && !m.includes("2.0-flash"));

  // Deduplicate while preserving order
  const modelQueue = Array.from(new Set(priorityList));

  let lastStatus = 500;
  let lastErrorText = "";

  for (const model of modelQueue) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000),
      });

      lastStatus = res.status;
      const responseText = await res.text();

      if (res.ok) {
        try {
          const data = JSON.parse(responseText);
          return { ok: true, status: 200, text: responseText, data };
        } catch {
          return { ok: true, status: 200, text: responseText };
        }
      }

      lastErrorText = responseText;

      // If error is 404 (model not found / retired), continue to next model
      if (res.status === 404) {
        continue;
      }

      // If auth or quota error, stop looping
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        break;
      }
    } catch (e: unknown) {
      lastErrorText = (e as Error).message || "Network request failed";
    }
  }

  return { ok: false, status: lastStatus, text: lastErrorText };
}
