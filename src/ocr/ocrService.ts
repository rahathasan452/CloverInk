import { App, requestUrl } from 'obsidian';
import { CloverInkSettings } from '../types';
import { extractOpenAiMessageText } from './ocrComment';
import { runOfflineTesseractOcr } from './offlineOcr';

export { extractOpenAiMessageText };

function buildPrompt(languageHint: string): string {
  const base =
    'Transcribe all handwritten and printed text visible in this image verbatim. ' +
    'Preserve line breaks, lists, headings, and math expressions cleanly. ' +
    'Return only the transcribed text with no extra commentary or markdown fences.';
  return languageHint.trim()
    ? `${base} Language/domain hint: ${languageHint.trim()}.`
    : base;
}

export function isOcrConfigured(settings: CloverInkSettings): boolean {
  if (settings.ocrProvider === 'manual') return false;
  if (settings.ocrProvider === 'offline-builtin') return true;
  if (settings.ocrProvider === 'gemini') {
    return Boolean(settings.ocrApiKey.trim());
  }
  // OpenAI-compatible can run keyless for local Ollama endpoints
  const ep = settings.ocrEndpoint.trim();
  const isLocal = ep.includes('localhost') || ep.includes('127.0.0.1');
  return Boolean(ep && (settings.ocrApiKey.trim() || isLocal));
}

export async function runOcrOnBase64Png(
  app: App,
  base64Png: string,
  settings: CloverInkSettings,
  onProgress?: (status: string) => void
): Promise<string> {
  if (settings.ocrProvider === 'manual') {
    return '';
  }

  if (settings.ocrProvider === 'offline-builtin') {
    return await runOfflineTesseractOcr(
      app,
      base64Png,
      settings.ocrOfflineLang || 'eng',
      onProgress
    );
  }

  const prompt = buildPrompt(settings.ocrLanguageHint);

  if (settings.ocrProvider === 'gemini') {
    const apiKey = settings.ocrApiKey.trim();
    if (!apiKey) {
      throw new Error('Gemini API key is missing. Set it in CloverInk settings or switch OCR provider to Built-in offline or Manual.');
    }
    onProgress?.('Sending image to Gemini Vision...');
    const model = settings.ocrModel.trim() || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const res = await requestUrl({
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: 'image/png',
                  data: base64Png,
                },
              },
            ],
          },
        ],
      }),
      throw: false,
    });

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Gemini OCR error (${res.status}): ${res.text.slice(0, 200)}`);
    }

    const data = res.json as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return parts
      .map((p) => p.text || '')
      .join('\n')
      .trim();
  }

  // OpenAI-compatible / Ollama / OpenRouter
  const endpoint = settings.ocrEndpoint.trim();
  if (!endpoint) {
    throw new Error('OCR endpoint URL is missing in CloverInk settings.');
  }
  onProgress?.('Sending image to OCR endpoint...');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.ocrApiKey.trim()) {
    headers.Authorization = `Bearer ${settings.ocrApiKey.trim()}`;
  }

  const model = settings.ocrModel.trim() || 'gpt-4o-mini';
  const res = await requestUrl({
    url: endpoint,
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: {
                url: `data:image/png;base64,${base64Png}`,
              },
            },
          ],
        },
      ],
      temperature: 0,
    }),
    throw: false,
  });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`OCR API error (${res.status}): ${res.text.slice(0, 200)}`);
  }

  const data = res.json as {
    choices?: Array<{
      message?: {
        content?: unknown;
      };
    }>;
  };

  return extractOpenAiMessageText(data?.choices?.[0]?.message?.content);
}
