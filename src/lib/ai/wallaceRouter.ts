// WALLACE — router de contexto PEREZOSO. Antes cada mensaje al chat cargaba
// TODOS los datos del usuario (rutinas, sesiones, récords) aunque preguntara
// "¿qué es el RPE?". Este módulo decide, mirando lo que el usuario escribió,
// QUÉ secciones de datos hacen falta para responder — y solo esas se consultan
// en la DB y se inyectan al prompt. Puro (sin I/O) para testearse directo.

import { foldText } from '@/lib/search'

export interface WallaceSections {
  routines: boolean   // rutinas propias (incluye las del coach, marcadas)
  sessions: boolean   // últimas sesiones de entrenamiento
  records: boolean    // récords personales (1RM estimado)
  nutrition: boolean  // comidas de la última semana + meta de macros
  coach: boolean      // rutinas asignadas por su coach (días + notas)
}

export const NO_SECTIONS: WallaceSections = {
  routines: false, sessions: false, records: false, nutrition: false, coach: false,
}

// Palabras gatillo por sección (sobre texto normalizado con foldText: sin
// acentos, minúsculas). Coincidencia por SUBCADENA, así "entrené"/"entrenamiento"
// caen con 'entren'. Mejor pecar de cargar de más que de responder sin datos.
const TRIGGERS: Record<keyof WallaceSections, string[]> = {
  routines: [
    'rutina', 'routine', 'split', 'plan de entren', 'mi plan', 'mis ejercicios',
    'que entreno', 'que me toca', 'dia de pierna', 'dia de pecho', 'ajusta', 'modifica',
    // inglés
    'my plan', 'my program', 'my exercises', 'workout plan', 'training plan',
    'leg day', 'chest day', 'push day', 'pull day', 'what do i train', 'adjust', 'modify',
  ],
  sessions: [
    // Caso real que se escapó: "¿cómo fue mi ÚLTIMA rutina de pierna?" y
    // "HICE esa rutina, ¿ves mis PESOS?" hablan de sesiones pasadas sin decir
    // "sesión". Los gatillos cubren tiempo pasado y referencias a lo hecho.
    'sesion', 'session', 'entrene', 'he entrenado', 'hice', 'ultima', 'ultimo',
    'como fue', 'como me fue', 'ayer', 'dias atras', 'anterior', 'historial',
    'registr', 'pesos', 'que peso', 'con cuanto', 'cuanto lev', 'volumen',
    'progreso', 'progress', 'avance', 'esta semana', 'semana pasada',
    'cuantas veces', 'frecuencia', 'sobreentren',
    // inglés
    'trained', 'i did', 'did i', 'my last', 'yesterday', 'history', 'my weights',
    'how much', 'lifted', 'this week', 'last week', 'how many times', 'frequency',
    'overtrain', 'how was my',
  ],
  records: [
    'record', 'pr ', 'prs', ' rm', '1rm', 'marca', 'maximo', 'max ', 'fuerza maxima',
    'cuanto levanto', 'cuanto lev', 'mi mejor', 'progreso', 'progress',
    // inglés
    'personal best', 'my best', 'one rep max', 'my max', 'strongest',
  ],
  nutrition: [
    // OJO: no incluir 'como' pelado — "¿cómo hago X?" lo dispararía siempre.
    'comida', 'comi', 'que como', 'comer', 'calor', 'kcal', 'prote', 'macro', 'dieta', 'nutri',
    'aliment', 'deficit', 'superavit', 'desayun', 'almuerz', 'cena', 'snack',
    'engord', 'adelgaz', 'bajar de peso', 'subir de peso', 'grasa', 'volumen limpio',
    'ayuno', 'suplement', 'creatina', 'batido',
    // inglés ('prote' ya cubre protein; ' eat' con espacio para no matchear
    // 'creatine'/'repeat'; 'fat ' con espacio final para no matchear 'fatigue')
    ' eat', 'food', 'meal', 'diet', 'carb', 'fat ', 'weight loss', 'lose weight',
    'gain weight', 'bulking', 'cutting', 'breakfast', 'lunch', 'dinner',
    'supplement', 'creatine', 'shake', 'fasting',
  ],
  coach: [
    'coach', 'entrenador', 'me asigno', 'me mando', 'me dio', 'mi profe',
    // inglés
    'trainer', 'assigned me', 'my trainer',
  ],
}

/** Decide qué secciones cargar mirando los ÚLTIMOS mensajes del usuario (los
 *  seguimientos como "¿y cómo lo mejoro?" heredan el tema de los anteriores). */
export function detectSections(userMessages: string[], window = 3): WallaceSections {
  const text = ' ' + userMessages.slice(-window).map(m => foldText(m)).join(' ') + ' '
  const out: WallaceSections = { ...NO_SECTIONS }
  for (const key of Object.keys(TRIGGERS) as (keyof WallaceSections)[]) {
    out[key] = TRIGGERS[key].some(kw => text.includes(kw))
  }
  // Preguntas de coach implican también ver las rutinas (las asignadas viven ahí).
  if (out.coach) out.routines = true
  return out
}

export function anySection(s: WallaceSections): boolean {
  return s.routines || s.sessions || s.records || s.nutrition || s.coach
}
