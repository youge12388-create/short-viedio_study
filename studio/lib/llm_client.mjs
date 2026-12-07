/**
 * OpenAI 兼容接口客户端（支持 DeepSeek / 豆包 / OpenAI / 本地 Ollama）
 */

export async function callOpenAiCompatible({ llmProvider, messages, temperature = 0.65, timeoutMs = 45000 }) {
  const baseUrl = String(llmProvider?.baseUrl || '').replace(/\/+$/, '');
  const apiKey = String(llmProvider?.apiKey || '').trim();
  const model = String(llmProvider?.model || '').trim();

  if (!baseUrl || !model) {
    throw new Error('大模型 Base URL 或 Model 未填写');
  }
  if (!apiKey && !baseUrl.includes('localhost') && !baseUrl.includes('127.0.0.1')) {
    throw new Error('未填写 API Key');
  }

  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      messages,
      temperature,
    }),
  });

  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`LLM HTTP ${resp.status}: ${text.slice(0, 220)}`);
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`LLM 返回非 JSON 响应: ${text.slice(0, 180)}`);
  }

  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('LLM 返回内容为空');
  }
  return String(content).trim();
}

export function extractJsonBlock(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('未能从大模型输出中解析出有效 JSON');
  }
}

export function isLiveLlmReady(settings) {
  const p = settings?.llmProvider;
  if (!p?.enabled) return false;
  if (!p.baseUrl || !p.model) return false;
  if (p.apiKey && p.apiKey.trim().length > 0) return true;
  return p.baseUrl.includes('localhost') || p.baseUrl.includes('127.0.0.1');
}
