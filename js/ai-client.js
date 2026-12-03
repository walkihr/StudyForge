/**
 * Direct browser-side AI generation (Google Gemini & OpenAI-compatible endpoints)
 * with automatic 429 rate-limit retry and structured JSON output.
 */

const AI_CFG_KEY = "sf_ai_config_v1";

export const AI_PRESETS = {
  gemini: {
    label: "Google Gemini (Free Tier via AI Studio)",
    defaultModel: "gemini-3.8-flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta"
  },
  groq: {
    label: "Groq (Free Tier — OpenAI Compatible)",
    defaultModel: "llama-3.3-70b-versatile",
    baseUrl: "https://api.groq.com/openai/v1/chat/completions"
  },
  openrouter: {
    label: "OpenRouter (Free / Paid Models)",
    defaultModel: "google/gemini-2.5-flash:free",
    baseUrl: "https://openrouter.ai/api/v1/chat/completions"
  },
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-4.1-mini",
    baseUrl: "https://api.openai.com/v1/chat/completions"
  },
  ollama: {
    label: "Local Ollama (Offline & Free)",
    defaultModel: "llama3.1",
    baseUrl: "http://localhost:11434/v1/chat/completions"
  }
};

export function getSavedAiConfig() {
  try {
    const raw = localStorage.getItem(AI_CFG_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    provider: "gemini",
    apiKey: "",
    model: AI_PRESETS.gemini.defaultModel,
    baseUrl: AI_PRESETS.gemini.baseUrl
  };
}

export function saveAiConfig(cfg) {
  localStorage.setItem(AI_CFG_KEY, JSON.stringify(cfg));
}

export async function listGeminiModels(apiKey) {
  if (!apiKey) throw new Error("Enter your Gemini API key first.");
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);

  const models = (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((name) => !/image|tts|audio|embedding|aqa|robotics/i.test(name));

  // Prefer flash models near the top, newest first
  models.sort((a, b) => {
    const aFlash = /flash/i.test(a) ? 0 : 1;
    const bFlash = /flash/i.test(b) ? 0 : 1;
    if (aFlash !== bFlash) return aFlash - bFlash;
    return b.localeCompare(a, undefined, { numeric: true });
  });
  return models;
}

async function callOnce({ provider, apiKey, baseUrl, model, prompt, signal }) {
  if (provider === "gemini") {
    if (!apiKey) throw new Error("Missing Gemini API key.");
    const cleanModel = (model || AI_PRESETS.gemini.defaultModel).replace(/^models\//, "");
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

    const res = await fetch(url, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.2
        }
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }

    const cand = data.candidates?.[0];
    if (cand?.finishReason === "MAX_TOKENS") {
      throw new Error("AI hit max output length—try a smaller Max Chunk Size or generate Klausurfragen separately.");
    }
    const text = (cand?.content?.parts || []).map((p) => p.text || "").join("");
    if (!text) throw new Error("Gemini returned an empty response.");
    return text;
  }

  // OpenAI-compatible (Groq / OpenRouter / OpenAI / Ollama)
  const endpoint = baseUrl || AI_PRESETS[provider]?.baseUrl;
  if (!endpoint) throw new Error("Missing API endpoint URL.");
  if (provider !== "ollama" && !apiKey) throw new Error("Missing API key.");

  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const body = {
    model: model || AI_PRESETS[provider]?.defaultModel,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.2
  };
  if (provider !== "ollama") {
    body.response_format = { type: "json_object" };
  }

  let res = await fetch(endpoint, { method: "POST", signal, headers, body: JSON.stringify(body) });
  // Fallback if provider/model rejects response_format
  if (res.status === 400 && body.response_format) {
    delete body.response_format;
    res = await fetch(endpoint, { method: "POST", signal, headers, body: JSON.stringify(body) });
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `API HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error("AI returned an empty response.");
  return text;
}

export async function generateCourseJsonWithRetry(cfg, onStatus) {
  const maxRetries = 2;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await callOnce(cfg);
    } catch (err) {
      if (err.name === "AbortError") throw err;
      const isRateLimit = err.status === 429 || /quota|rate.?limit|429/i.test(err.message || "");
      if (isRateLimit && attempt < maxRetries) {
        const waitSec = 20 * (attempt + 1);
        onStatus?.(`⏳ Rate limit hit — waiting ${waitSec}s before retrying...`);
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }
      throw err;
    }
  }
}
