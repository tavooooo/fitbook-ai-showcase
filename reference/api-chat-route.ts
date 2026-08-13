import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { z } from 'zod'
import { WALLACE_SYSTEM_PROMPT, buildUserContext } from '@/lib/ai/wallace'
import { getWallaceData, renderWallaceData, renderExerciseCatalog } from '@/lib/ai/wallaceContext'
import { detectSections } from '@/lib/ai/wallaceRouter'
import { saveWallaceExchange } from '@/lib/ai/wallaceHistory'
import { retrieveKb, renderKbContext } from '@/lib/ai/wallaceKb'
import { recordKbGap, looksLikeRealQuestion } from '@/lib/ai/kbGaps'
import { greetingName } from '@/lib/userName'
import { getUserPlan, FREE_LIMITS } from '@/lib/plan'
import { consumeQuota, refundQuota } from '@/lib/aiQuota'
import { isAdminEmail } from '@/lib/admin'
import { sanitizeForPrompt } from '@/lib/sanitizeText'
import { getLocale } from '@/lib/i18n/server'
import { coachDict } from '@/lib/i18n/dict/coach'

// Motores de IA para Wallace.
// - Gemini: endpoint NATIVO de streaming (streamGenerateContent?alt=sse). Se usa
//   el nativo y NO el compatible-con-OpenAI porque las API keys nuevas de Google
//   (formato "Auth key" con prefijo `AQ.`, las que emite AI Studio desde 2026)
//   dan 401 en el OpenAI-compat pero SÍ funcionan en el nativo. Su SSE trae otra
//   forma (data: {candidates:[{content:{parts:[{text}]}}]}).
// - Groq: formato OpenAI (data: {choices:[{delta:{content}}]}).
// El parseo del stream de más abajo elige la forma según `provider.kind`.
// `gemini-flash-latest`: alias que apunta al flash estable vigente. Se usa el
// alias y no una versión fija (2.5-flash-lite, etc.) porque Google retira las
// versiones concretas seguido y dejaban de responder (404 "no longer available").
// Vercel corta las funciones al maxDuration; sin esto una respuesta larga
// (varias tarjetas de rutina) moría a mitad de stream = "respuestas a medias".
export const maxDuration = 60

// FALLBACK POR MODELO (mismo patrón que /api/meals/estimate): cada proveedor
// trae una LISTA de modelos en orden de preferencia. Google y Groq retiran
// modelos seguido (404/400 "decommissioned") y sin esta lista el chat moría
// entero aunque el proveedor tuviera otros modelos vivos. Los cupos (429) de
// Groq/Gemini además son POR MODELO, así que probar el siguiente también salva.
const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-3.5-flash', 'gemini-flash-lite-latest']
const geminiUrl = (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
const GROQ_MODELS = ['llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'qwen/qwen3.6-27b']

type ProviderKind = 'gemini' | 'openai'
interface Provider { kind: ProviderKind; url: string; key: string; model: string; name: string }

// Intentos en ORDEN de preferencia: todos los modelos de Gemini (si su key
// está), luego todos los de Groq. Si un modelo falla (401, 429 de cupo, 404
// retirado, 503, red), se CAE SOLO al siguiente en la misma petición.
function getProviders(): Provider[] {
  const list: Provider[] = []
  const gk = process.env.GEMINI_API_KEY
  const qk = process.env.GROQ_API_KEY
  if (gk) for (const m of GEMINI_MODELS) list.push({ kind: 'gemini', url: geminiUrl(m), key: gk, model: m, name: `Gemini:${m}` })
  if (qk) for (const m of GROQ_MODELS) list.push({ kind: 'openai', url: GROQ_URL, key: qk, model: m, name: `Groq:${m}` })
  return list
}

// Convierte los mensajes (formato OpenAI: role user/assistant + system aparte) al
// formato NATIVO de Gemini: systemInstruction + contents con role user/model.
function toGeminiBody(sysPrompt: string, msgs: { role: string; content: string }[]) {
  return {
    systemInstruction: { parts: [{ text: sysPrompt }] },
    contents: msgs
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: 4096, temperature: 0.7 },
  }
}

export async function POST(req: Request) {
  // Idioma: los mensajes de error de la API salen en el idioma de la app
  // (cookie fitmark-locale), pero Wallace responde en el idioma en que le
  // ESCRIBEN. Si preguntan en inglés contesta en inglés aunque la app esté en
  // español, y al revés; el idioma de la app solo decide el arranque y los
  // casos ambiguos (un "ok", un número, un nombre de ejercicio suelto).
  const locale = await getLocale()
  const t = coachDict[locale]
  const localeLine = [
    'IDIOMA (regla dura, por encima del formato y la personalidad):',
    '- Responde SIEMPRE en el idioma del ÚLTIMO mensaje del usuario. Si te',
    '  escriben en inglés, respondes en inglés; en español, en español.',
    '- Si el usuario cambia de idioma a mitad de la conversación, cambia con él',
    '  desde ese mensaje — no sigas en el idioma anterior.',
    '- Si el último mensaje es demasiado corto o ambiguo para saberlo ("ok",',
    '  "3x10", el nombre de un ejercicio, un número), usa el idioma del último',
    '  mensaje que SÍ se pudo identificar; y si tampoco hay, ' +
      (locale === 'en' ? 'responde en inglés.' : 'responde en español.'),
    '- Traduce TODO lo que escribas tú: también los nombres de las rutinas, los',
    '  títulos de las tarjetas y las preguntas de cierre. Los nombres de los',
    '  ejercicios van como aparecen en el catálogo que te pasé.',
  ].join('\n')

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: t.apiUnauthorized }, { status: 401 })

  const providers = getProviders()
  if (providers.length === 0) {
    // El detalle (qué API key falta) va al log del servidor, no al usuario.
    console.error('[chat] sin proveedor de IA configurado (falta GEMINI_API_KEY o GROQ_API_KEY)')
    return Response.json({ error: t.apiNoProvider }, { status: 503 })
  }

  // Validación estricta del body: roles acotados (nadie inyecta 'system'),
  // tamaño limitado (nadie quema la cuota de Groq) y trustLevel 1-3. Va ANTES
  // del gate de cupo para no gastar una ronda al admin ni contar un mensaje
  // por una petición malformada.
  const ChatBody = z.object({
    messages: z.array(z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string().min(1).max(4000),
    })).min(1).max(40),
    trustLevel: z.number().int().min(1).max(3).optional(),
  })
  const parsed = ChatBody.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: t.apiInvalidRequest }, { status: 400 })
  const { messages, trustLevel = 1 } = parsed.data

  // Datos REALES del usuario para el contexto: se lanzan YA, en paralelo con
  // la verificación de cupo (son independientes) — antes iban en serie y
  // sumaban toda su latencia al primer token de cada respuesta.
  // CARGA PEREZOSA: el router mira los últimos mensajes del usuario y decide
  // qué secciones (rutinas/sesiones/récords/comida/coach) hacen falta; solo
  // esas se consultan. Una pregunta teórica ("¿qué es el RPE?") no toca la DB.
  const admin = createAdminClient()
  const sections = detectSections(messages.filter(m => m.role === 'user').map(m => m.content))
  const wallaceDataPromise = getWallaceData(supabase, admin, user.id, user.user_metadata ?? {}, sections)

  // Gate freemium de Wallace: el plan gratuito tiene un cupo mensual de
  // mensajes. Leemos el metadata FRESCO con el admin client (el del JWT queda
  // desactualizado hasta ~1h, así que el contador no sería fiable) y decidimos
  // plan + cupo desde ahí. Los admins salen siempre PREMIUM ⇒ sin tope.
  const { data: fresh } = await admin.auth.admin.getUserById(user.id)
  const freshUser = fresh?.user ?? user
  const plan = getUserPlan(freshUser)
  const now = new Date()

  // Cupo mensual: comprobar y consumir en la MISMA sentencia SQL (RPC atómica).
  // Se consume AQUÍ, antes de llamar al proveedor, y no después de que responda:
  // si se consumiera después, dos peticiones simultáneas pasarían las dos el
  // gate, las dos llamarían a la IA y la carrera se descubriría demasiado tarde.
  // El precio de adelantarlo es tener que devolverlo si el proveedor falla, que
  // es justo lo que hace el refund de más abajo.
  let quotaPeriodUsed: string | null = null
  if (plan === 'FREE') {
    const q = await consumeQuota(admin, user.id, 'coach', now, FREE_LIMITS.coachMessagesPerMonth)
    if (!q.allowed) {
      return Response.json(
        {
          error: t.apiLimitReached(FREE_LIMITS.coachMessagesPerMonth),
          code: 'COACH_LIMIT',
        },
        { status: 402 }
      )
    }
    quotaPeriodUsed = q.period
  }

  const name = greetingName(user, 'Usuario')

  // Datos REALES del usuario (rutinas, sesiones, récords, perfil) — lanzados
  // arriba en paralelo con el gate. Falla en silencio → contexto parcial.
  const wallaceData = await wallaceDataPromise

  const userContext = buildUserContext({
    name,
    gender: user.user_metadata?.gender ?? null,
    fitnessGoal: user.user_metadata?.fitnessGoal ?? null,
    experienceLevel: user.user_metadata?.experienceLevel ?? null,
    weightKg: wallaceData.profile.weightKg ?? user.user_metadata?.weightKg ?? null,
    trustLevel,
    plan: plan === 'PREMIUM' ? 'PRO' : 'BASIC',
    prs: {},
    lastWorkout: wallaceData.recentSessions[0]?.name ?? null,
    currentRoutine: wallaceData.routines[0]?.name ?? null,
    activeDeloadWeek: false,
  })

  // Base de conocimiento: recuperamos los artículos relevantes a la última
  // pregunta del usuario y los inyectamos (con sus referencias) al prompt.
  const lastUserMsg = [...messages].reverse().find(m => m.role === 'user')?.content ?? ''
  const kbArticles = retrieveKb(lastUserMsg, 4)
  const kbContext = renderKbContext(kbArticles)

  // Hueco de la KB (lado servidor): si la búsqueda no encontró NINGÚN artículo y
  // la pregunta tiene sustancia, la registramos para investigarla y agregarla.
  // Fire-and-forget: nunca bloquea ni rompe la respuesta.
  if (kbArticles.length === 0 && looksLikeRealQuestion(lastUserMsg)) {
    void recordKbGap({ question: lastUserMsg, source: 'server' })
  }

  // Base del prompt = prompt de Wallace + la línea de idioma (así los
  // reintentos de abajo también responden en el idioma del usuario).
  const basePrompt = WALLACE_SYSTEM_PROMPT + '\n' + localeLine
  const systemPrompt = basePrompt + '\n' + userContext + '\n' + renderWallaceData(wallaceData) + '\n' + renderExerciseCatalog() + '\n' + kbContext

  // Tope defensivo: enviamos como mucho los últimos 20 turnos. Un historial
  // muy largo (o corrupto) podía exceder el límite de tokens del proveedor y
  // hacer fallar CADA envío ("mucha demanda" permanente para esa cuenta); con
  // el recorte la petición siempre queda acotada.
  // Saneamos el contenido de los mensajes por si trae caracteres de control o
  // surrogates cortados (mismo motivo que el prompt: no romper la petición).
  const recentMessages = messages.slice(-20).map(m => ({ ...m, content: sanitizeForPrompt(m.content) }))

  // Intenta los proveedores en orden con un prompt dado: UN intento por
  // proveedor. Gemini primero; si no responde (503 "high demand", 429 de cupo,
  // caída de red), cae de inmediato a Groq —el respaldo fiable— en la misma
  // petición, sin reintentar Gemini (así el usuario no espera de más). Devuelve
  // la Response OK o null si todos fallan.
  let lastErr = 'Sin proveedores disponibles'
  let lastStatus = 503
  const attemptErrors: string[] = []
  async function callProviders(sysPrompt: string): Promise<{ res: Response; provider: Provider } | null> {
    const sys = sanitizeForPrompt(sysPrompt)
    for (const provider of providers) {
      try {
        // Cada proveedor tiene su forma de request y de auth:
        // - Gemini nativo: body {systemInstruction, contents, generationConfig},
        //   header x-goog-api-key.
        // - Groq (OpenAI): body {messages, max_tokens, stream}, Bearer.
        const isGemini = provider.kind === 'gemini'
        const reqBody = isGemini
          ? toGeminiBody(sys, recentMessages)
          : { model: provider.model, messages: [{ role: 'system', content: sys }, ...recentMessages], max_tokens: 4096, temperature: 0.7, stream: true }
        const headers: Record<string, string> = isGemini
          ? { 'x-goog-api-key': provider.key, 'Content-Type': 'application/json' }
          : { 'Authorization': `Bearer ${provider.key}`, 'Content-Type': 'application/json' }
        // Timeout de conexión SOLO para la fase de headers: si el proveedor no
        // responde en 12s (colgado), abortamos y caemos al siguiente. El timer
        // se DESARMA apenas llegan los headers — un AbortSignal.timeout() a
        // secas seguiría armado durante todo el stream y lo cortaría a los 12s.
        const connCtrl = new AbortController()
        const connTimer = setTimeout(() => connCtrl.abort(), 12_000)
        let res: Response
        try {
          res = await fetch(provider.url, { method: 'POST', headers, body: JSON.stringify(reqBody), signal: connCtrl.signal })
        } finally {
          clearTimeout(connTimer)
        }
        if (res.ok && res.body) return { res, provider }
        lastErr = `${provider.name}: ${(await res.text()).slice(0, 200)}`
        lastStatus = res.status
        attemptErrors.push(`${provider.name}=${res.status}`)
      } catch (e) {
        lastErr = `${provider.name}: ${e instanceof Error ? e.message : 'error de red'}`
        lastStatus = 503
        attemptErrors.push(`${provider.name}=net`)
      }
    }
    return null
  }

  // 1) Con el prompt COMPLETO (datos del usuario + catálogo + KB).
  let aiRes = await callProviders(systemPrompt)

  // 2) Si falló, reintento SIN los DATOS PERSONALES del usuario (rutinas,
  // sesiones, récords) —el sospechoso nº1 cuando a una cuenta le falla siempre
  // y a otra no— pero CONSERVANDO el catálogo de ejercicios y la KB. Así, aunque
  // pierda la personalización de ese mensaje, sigue teniendo sus TARJETAS de
  // rutina y sus fuentes, en vez de un Wallace "pelado".
  if (!aiRes) {
    console.warn(`[chat] prompt completo falló (${lastStatus}), reintento sin datos del usuario | user=${user.id.slice(0, 8)}`)
    aiRes = await callProviders(basePrompt + '\n' + userContext + '\n' + renderExerciseCatalog() + '\n' + kbContext)
  }

  // 3) Último recurso: prompt mínimo (solo base + contexto corto). Muy raro;
  // solo si ni con el catálogo pasa (p. ej. el catálogo mismo es el problema).
  if (!aiRes) {
    console.warn(`[chat] reintento sin datos también falló (${lastStatus}), prompt mínimo | user=${user.id.slice(0, 8)}`)
    aiRes = await callProviders(basePrompt + '\n' + userContext)
  }

  if (!aiRes) {
    // Mensaje amable (el técnico va a consola): el usuario no debe ver el JSON
    // crudo del 503 de Gemini. El log incluye proveedores configurados, status
    // y error real para diagnosticar en Vercel (ej. "429 quota" = cupo de
    // Gemini agotado → falta GROQ_API_KEY de respaldo).
    console.error(
      `[chat] proveedores fallaron | user=${user.id.slice(0, 8)} plan=${plan} | intentos=[${attemptErrors.join(' ')}] | promptChars=${systemPrompt.length} msgs=${messages.length} | status=${lastStatus} | ${lastErr}`
    )
    // Ningún proveedor respondió: devolvemos el mensaje que se había cobrado
    // por adelantado. Sin esto, un 429 de Gemini le gastaría el cupo al usuario
    // sin darle nada a cambio.
    if (quotaPeriodUsed) await refundQuota(admin, user.id, 'coach', quotaPeriodUsed)

    return Response.json(
      { error: lastStatus === 429 ? t.apiQuota : t.apiBusy },
      { status: lastStatus === 429 ? 429 : 503 }
    )
  }

  // A partir de aquí el proveedor aceptó y el mensaje queda consumido: abortar
  // el stream a media respuesta NO devuelve el cupo, porque la llamada ya se
  // pagó igual.

  // Forward SSE stream → plain text chunks for the client. El SSE de Gemini
  // nativo y el de Groq (OpenAI) traen distinta forma; elegimos según el
  // proveedor que respondió.
  const streamKind = aiRes.provider.kind
  // Texto completo de la respuesta: se acumula para persistir el intercambio
  // (historial de Wallace) cuando el stream termina.
  let assistantText = ''
  const readable = new ReadableStream({
    async start(controller) {
      const reader = aiRes.res.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      // Watchdog de inactividad: si el proveedor deja de mandar bytes por 25s
      // a MITAD de stream, cerramos limpio con lo que llegó (el cliente muestra
      // el texto parcial) en vez de dejar la respuesta colgada para siempre.
      // El timer se LIMPIA en cada lectura que sí llega (si no, cortaría a los
      // 25s aunque el stream esté fluyendo).
      const IDLE_MS = 25_000
      const readWithIdle = async () => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const idle = new Promise<{ done: true; value?: undefined }>(resolve => {
          timer = setTimeout(() => { reader.cancel().catch(() => {}); resolve({ done: true }) }, IDLE_MS)
        })
        try {
          return await Promise.race([reader.read(), idle])
        } finally {
          clearTimeout(timer)
        }
      }

      try {
        while (true) {
          const { done, value } = await readWithIdle()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() ?? ''

          for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed.startsWith('data: ')) continue
            const payload = trimmed.slice(6)
            if (payload === '[DONE]') continue
            try {
              const json = JSON.parse(payload)
              const text: string = streamKind === 'gemini'
                ? (json.candidates?.[0]?.content?.parts?.[0]?.text ?? '')
                : (json.choices?.[0]?.delta?.content ?? '')
              if (text) {
                assistantText += text
                controller.enqueue(new TextEncoder().encode(text))
              }
            } catch {
              // skip malformed chunk
            }
          }
        }
      } finally {
        controller.close()
        // Historial: persiste el par pregunta+respuesta (con retención) al
        // cerrar el stream. Fire-and-forget: no retrasa el fin de la respuesta
        // y un fallo aquí jamás la rompe. Si el watchdog cortó a mitad, se
        // guarda el texto parcial (es lo que el usuario vio).
        void saveWallaceExchange(admin, user.id, lastUserMsg, assistantText)
      }
    },
  })

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    },
  })
}

// ── Diagnóstico (solo ADMIN): GET /api/chat ─────────────────────────────────
// Hace un ping mínimo (1 token, sin stream) a CADA proveedor+modelo del chat y
// devuelve el status de cada uno. Para saber en segundos si el problema es
// cupo (429), key inválida (401/403), modelo retirado (404/400) o red, sin
// tener que bucear en los logs de Vercel.
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !isAdminEmail(user.email)) return Response.json({ error: 'admin only' }, { status: 403 })

  const results: { provider: string; status: number | string; detail?: string }[] = []
  const gk = process.env.GEMINI_API_KEY
  const qk = process.env.GROQ_API_KEY
  if (!gk) results.push({ provider: 'Gemini', status: 'sin GEMINI_API_KEY' })
  if (!qk) results.push({ provider: 'Groq', status: 'sin GROQ_API_KEY' })

  const ping = async (name: string, run: () => Promise<Response>) => {
    try {
      const res = await run()
      const detail = res.ok ? undefined : (await res.text().catch(() => '')).slice(0, 180)
      results.push({ provider: name, status: res.status, detail })
    } catch (e) {
      results.push({ provider: name, status: 'net', detail: e instanceof Error ? e.message : 'error de red' })
    }
  }

  if (gk) {
    for (const m of GEMINI_MODELS) {
      await ping(`Gemini:${m}`, () => fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': gk, 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 1 } }),
          signal: AbortSignal.timeout(10_000),
        }))
    }
  }
  if (qk) {
    for (const m of GROQ_MODELS) {
      await ping(`Groq:${m}`, () => fetch(GROQ_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${qk}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: m, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 }),
        signal: AbortSignal.timeout(10_000),
      }))
    }
  }
  return Response.json({ ok: true, results })
}
