// Completado de IA NO-streaming (una sola respuesta de texto), reutilizable
// fuera del chat. Mismo par de proveedores que Wallace: Gemini primero y, si no
// responde, Groq. Devuelve el texto o null si todos fallan.

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
const GEMINI_MODEL = 'gemini-2.5-flash-lite'
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
const GROQ_MODEL = 'llama-3.3-70b-versatile'

interface Provider { url: string; key: string; model: string; name: string }

function providers(): Provider[] {
  const list: Provider[] = []
  if (process.env.GEMINI_API_KEY) list.push({ url: GEMINI_URL, key: process.env.GEMINI_API_KEY, model: GEMINI_MODEL, name: 'Gemini' })
  if (process.env.GROQ_API_KEY) list.push({ url: GROQ_URL, key: process.env.GROQ_API_KEY, model: GROQ_MODEL, name: 'Groq' })
  return list
}

export async function aiComplete(system: string, user: string, maxTokens = 1600): Promise<string | null> {
  for (const p of providers()) {
    try {
      const res = await fetch(p.url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${p.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: p.model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          max_tokens: maxTokens,
          stream: false,
        }),
      })
      if (!res.ok) continue
      const json = await res.json()
      const text: string | undefined = json?.choices?.[0]?.message?.content
      if (text && text.trim()) return text.trim()
    } catch { /* siguiente proveedor */ }
  }
  return null
}
