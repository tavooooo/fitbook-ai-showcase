// Recuperación (RAG ligero) de la base de conocimiento de Wallace.
//
// La KB (`wallace-kb/wallace-wiki.wkml`) son 262 artículos etiquetados, cada uno
// con title/tldr/body/coach/evidence. En vez de meterla entera en cada mensaje
// (~560KB, insostenible), recuperamos por PALABRAS CLAVE/TAGS los pocos
// artículos relevantes a la pregunta y solo esos se inyectan al prompt. Sin
// embeddings ni infraestructura: la KB ya está muy bien etiquetada, así que el
// match por tags/título rinde bien. Se puede subir a embeddings más adelante.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface KbArticle {
  id: string
  section: string
  tags: string[]
  title: string
  tldr: string
  body: string
  coach: string
  evidence: string // referencia / nivel de evidencia (para citar si lo piden)
  // Texto normalizado precomputado para buscar rápido.
  _tags: string
  _title: string
  _tldr: string
  _body: string
}

// minúsculas + sin acentos (búsqueda tolerante en español).
function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

const tag = (block: string, name: string): string => {
  const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i'))
  return m ? m[1].trim() : ''
}

// Parsea el WKML a artículos. Regex (no XML lib): la estructura es regular y el
// body solo lleva markdown ligero, nunca sub-etiquetas XML.
export function parseWkml(xml: string): KbArticle[] {
  const articles: KbArticle[] = []
  const sectionRe = /<section\b[^>]*\btitle="([^"]*)"[^>]*>([\s\S]*?)<\/section>/gi
  let sm: RegExpExecArray | null
  while ((sm = sectionRe.exec(xml)) !== null) {
    const sectionTitle = sm[1]
    const inner = sm[2]
    const artRe = /<article\b([^>]*)>([\s\S]*?)<\/article>/gi
    let am: RegExpExecArray | null
    while ((am = artRe.exec(inner)) !== null) {
      const attrs = am[1]
      const block = am[2]
      const id = (attrs.match(/\bid="([^"]*)"/) ?? [])[1] ?? ''
      const tagsRaw = (attrs.match(/\btags="([^"]*)"/) ?? [])[1] ?? ''
      const tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean)
      const title = tag(block, 'title')
      const tldr = tag(block, 'tldr')
      const body = tag(block, 'body')
      const coach = tag(block, 'coach')
      const evidence = tag(block, 'evidence')
      articles.push({
        id, section: sectionTitle, tags, title, tldr, body, coach, evidence,
        _tags: norm(tags.join(' ')), _title: norm(title), _tldr: norm(tldr), _body: norm(body),
      })
    }
  }
  return articles
}

// Palabras muy comunes que no aportan a la búsqueda (español + inglés: la KB
// también atiende preguntas en inglés — ver glosario EN→ES más abajo).
const STOP = new Set([
  'que', 'con', 'por', 'para', 'los', 'las', 'del', 'una', 'uno', 'unos', 'unas',
  'como', 'mas', 'muy', 'sin', 'sus', 'este', 'esta', 'esto', 'esos', 'esas',
  'cual', 'cuales', 'donde', 'cuando', 'cuanto', 'porque', 'pero', 'esa', 'ese',
  'hay', 'son', 'ser', 'estar', 'tengo', 'tiene', 'tienen', 'puedo', 'puede',
  'quiero', 'sobre', 'entre', 'segun', 'cada', 'todo', 'toda', 'todos', 'todas',
  'wallace', 'hola', 'gracias', 'dime', 'dame', 'explica', 'explicame',
  // inglés
  'the', 'and', 'you', 'your', 'for', 'with', 'what', 'how', 'can', 'could',
  'should', 'would', 'are', 'was', 'were', 'been', 'have', 'has', 'had', 'does',
  'about', 'want', 'need', 'get', 'give', 'tell', 'please', 'thanks', 'hello',
  'that', 'this', 'these', 'those', 'when', 'where', 'which', 'why', 'much',
  'many', 'more', 'most', 'some', 'any', 'all', 'not', 'but', 'from', 'into',
  'than', 'then', 'them', 'they', 'there', 'their', 'will', 'just', 'like',
  'know', 'let', 'good', 'best', 'way', 'per', 'each', 'take', 'make', 'doing',
])

// Glosario EN→ES: la KB está escrita y ETIQUETADA en español, así que una
// pregunta en inglés no matchea nada por sí sola ("protein" nunca aparece en
// tags/títulos). Cada token inglés reconocido se EXPANDE con sus equivalentes
// del vocabulario real de la KB (tags arriba en este archivo: proteina,
// hipertrofia, descanso…) antes de puntuar. La respuesta luego sale en el
// idioma del usuario (localeLine en api/chat) — aquí solo se traduce la BÚSQUEDA.
const EN_ES: Record<string, string[]> = {
  // nutrición
  protein: ['proteina'], proteins: ['proteina'],
  carb: ['carbohidratos'], carbs: ['carbohidratos'], carbohydrate: ['carbohidratos'], carbohydrates: ['carbohidratos'],
  fat: ['grasa'], fats: ['grasas'],
  calorie: ['calorias'], calories: ['calorias'],
  surplus: ['superavit'],
  diet: ['dieta'], nutrition: ['nutricion'],
  meal: ['comida'], meals: ['comidas'], food: ['comida', 'alimentos'], eat: ['comer'], eating: ['comer'],
  breakfast: ['desayuno'], lunch: ['almuerzo'], dinner: ['cena'],
  bulk: ['volumen', 'superavit'], bulking: ['volumen', 'superavit'],
  cut: ['definicion'], cutting: ['definicion'],
  lose: ['perdida', 'bajar'], loss: ['perdida'], gain: ['ganancia', 'subir'], gaining: ['ganancia'],
  weight: ['peso'],
  fasting: ['ayuno'],
  hydration: ['hidratacion'], water: ['agua'],
  supplement: ['suplementos'], supplements: ['suplementos'],
  creatine: ['creatina'], caffeine: ['cafeina'], casein: ['caseina'], whey: ['suero', 'proteina'],
  shake: ['batido'],
  hunger: ['hambre', 'saciedad'], cravings: ['antojos'],
  vegetarian: ['vegetariano'], vegan: ['vegano', 'vegetariano'],
  // entrenamiento
  training: ['entrenamiento'], train: ['entrenar'], workout: ['entrenamiento'], workouts: ['entrenamiento'],
  exercise: ['ejercicio'], exercises: ['ejercicios'],
  set: ['serie'], sets: ['series'],
  rep: ['repeticion'], reps: ['repeticiones'], repetition: ['repeticion'], repetitions: ['repeticiones'],
  rest: ['descanso'], recovery: ['recuperacion'],
  sleep: ['sueno', 'dormir'],
  strength: ['fuerza'], hypertrophy: ['hipertrofia'],
  muscle: ['musculo', 'muscular'], muscles: ['musculos'],
  volume: ['volumen'], intensity: ['intensidad'], frequency: ['frecuencia'],
  overload: ['sobrecarga'], progression: ['progresion'], progress: ['progreso'],
  plateau: ['estancamiento'], deload: ['descarga', 'deload'],
  failure: ['fallo'], tempo: ['tempo'], technique: ['tecnica'], form: ['tecnica'],
  warmup: ['calentamiento'], stretch: ['estiramiento'], stretching: ['estiramiento'],
  mobility: ['movilidad'], flexibility: ['flexibilidad'],
  cardio: ['cardio'], running: ['correr', 'cardio'],
  beginner: ['principiante'], beginners: ['principiantes'], advanced: ['avanzado'],
  overtraining: ['sobreentrenamiento'], fatigue: ['fatiga'], soreness: ['agujetas', 'dolor'], sore: ['dolor'],
  injury: ['lesion'], injuries: ['lesiones'], pain: ['dolor'],
  routine: ['rutina'], program: ['plan', 'rutina'], split: ['split'],
  compound: ['compuestos'], isolation: ['aislamiento'],
  machine: ['maquinas'], machines: ['maquinas'], dumbbell: ['mancuerna'], dumbbells: ['mancuernas'],
  barbell: ['barra'], cable: ['polea'], bodyweight: ['peso corporal'],
  // ejercicios y músculos
  squat: ['sentadilla'], squats: ['sentadilla'],
  deadlift: ['peso muerto'], deadlifts: ['peso muerto'],
  bench: ['banca', 'press de banca'], press: ['press'],
  row: ['remo'], rows: ['remo'],
  pullup: ['dominadas'], pullups: ['dominadas'], chinup: ['dominadas'], chinups: ['dominadas'],
  pulldown: ['jalon'], curl: ['curl'], lunge: ['zancada'], lunges: ['zancada'],
  chest: ['pecho', 'pectoral'], back: ['espalda'], shoulder: ['hombro'], shoulders: ['hombro'],
  // La espalda partida en cuatro (§ MUSCLE_KEY_TO_GROUP). `back` se queda como
  // está —los artículos hablan de «espalda» en general— y estos van a la parte
  // concreta que nombran. Van en singular Y plural porque la consulta llega tal
  // cual la escribió el usuario: `tokenize` no lematiza.
  // «lower back» y «upper back» NO se pueden poner aquí: esta tabla se consulta
  // por TOKEN suelto, así que la frase llega partida y solo se buscaría 'lower'
  // / 'upper'. Mapear esas dos palabras sería peor que no hacerlo («lower body»,
  // «upper body»); tal como está, la frase cae en `back` → 'espalda', que es
  // justo el artículo que se quiere.
  lat: ['dorsal'], lats: ['dorsal', 'dorsales'],
  trap: ['trapecio'], traps: ['trapecio'],
  forearm: ['antebrazo'], forearms: ['antebrazo', 'antebrazos'],
  adductor: ['aductor'], adductors: ['aductores'],
  lumbar: ['lumbar', 'lumbares'],
  leg: ['pierna'], legs: ['piernas'], arm: ['brazo'], arms: ['brazo'],
  glute: ['gluteos'], glutes: ['gluteos'], biceps: ['biceps'], triceps: ['triceps'],
  abs: ['abdominales', 'core'], core: ['core'], calf: ['pantorrilla'], calves: ['pantorrilla'],
  hamstring: ['isquios'], hamstrings: ['isquios'], quad: ['cuadriceps'], quads: ['cuadriceps'],
  hip: ['cadera'], knee: ['rodilla'], elbow: ['codo'], wrist: ['muneca'], ankle: ['tobillo'],
  spine: ['columna'], posture: ['postura'],
  // salud / otros
  hormone: ['hormonas'], hormones: ['hormonas'], metabolism: ['metabolismo'],
  women: ['mujer', 'mujeres'], female: ['mujer'], aging: ['envejecimiento'],
  motivation: ['motivacion'], habit: ['habitos'], habits: ['habitos'], consistency: ['constancia', 'adherencia'],
  myth: ['mito'], myths: ['mitos'],
}

function tokenize(q: string): string[] {
  const base = norm(q).split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !STOP.has(t))
  const out = new Set<string>()
  for (const t of base) {
    out.add(t)
    for (const es of EN_ES[t] ?? []) out.add(es)
  }
  return [...out]
}

// Puntúa un artículo contra los tokens de la consulta.
function score(a: KbArticle, tokens: string[]): number {
  let s = 0
  for (const t of tokens) {
    if (a._tags.includes(t)) s += 5   // los tags son palabras clave curadas
    if (a._title.includes(t)) s += 3
    if (a._tldr.includes(t)) s += 2
    else if (a._body.includes(t)) s += 1 // cuerpo: solo si no matcheó ya en tldr
  }
  return s
}

// Devuelve los top-k artículos relevantes (por encima de un umbral mínimo).
export function retrieveFromArticles(articles: KbArticle[], query: string, k = 4): KbArticle[] {
  const tokens = tokenize(query)
  if (tokens.length === 0) return []
  return articles
    .map(a => ({ a, s: score(a, tokens) }))
    .filter(x => x.s >= 4)
    .sort((x, y) => y.s - x.s)
    .slice(0, k)
    .map(x => x.a)
}

// ── Carga perezosa + caché del WKML en el servidor ──────────────────────────
let cache: KbArticle[] | null = null
function loadArticles(): KbArticle[] {
  if (cache) return cache
  try {
    const xml = readFileSync(join(process.cwd(), 'wallace-kb', 'wallace-wiki.wkml'), 'utf8')
    cache = parseWkml(xml)
  } catch (e) {
    console.error('[wallaceKb] no se pudo cargar la KB:', e)
    cache = []
  }
  return cache
}

// Recupera de la KB real (falla en silencio → []).
export function retrieveKb(query: string, k = 4): KbArticle[] {
  try {
    return retrieveFromArticles(loadArticles(), query, k)
  } catch {
    return []
  }
}

// Renderiza los artículos recuperados como bloque para el system prompt,
// incluyendo la REFERENCIA de cada uno para poder citarla si la piden.
export function renderKbContext(articles: KbArticle[]): string {
  if (articles.length === 0) return ''
  const parts = [
    '',
    '─── BASE DE CONOCIMIENTO — TU PRIMERA FUENTE (consúltala ANTES de responder) ───',
    'Estos artículos, basados en evidencia, son tu PRIMERA fuente de verdad para',
    'rutinas, lesiones, nutrición y suplementos. Apóyate PRIMERO en ellos; solo',
    'complementa con tu conocimiento general si el artículo no alcanza. No inventes',
    'cifras: si no está aquí ni en tu conocimiento base, dilo.',
    '',
    'CITA LA FUENTE SIEMPRE que hagas una afirmación importante que venga de un',
    'artículo (lesiones, ciencia de nutrición/suplementos, recomendaciones con',
    'respaldo): cierra ESA burbuja con una última línea corta "Fuente: <Referencia',
    'del artículo>". La app la muestra en pequeño abajo. Una sola línea, sin adornos.',
    'Para charla casual o motivación no hace falta fuente.',
  ]
  for (const a of articles) {
    const body = a.body.length > 700 ? a.body.slice(0, 700) + '…' : a.body
    parts.push(
      `\n▸ ${a.title} [${a.section}]`,
      `Resumen: ${a.tldr}`,
      `Detalle: ${body}`,
      a.coach ? `Cómo comunicarlo: ${a.coach}` : '',
      a.evidence ? `Referencia: ${a.evidence}` : '',
    )
  }
  return parts.filter(Boolean).join('\n')
}
