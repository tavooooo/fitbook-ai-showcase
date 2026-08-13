import { describe, it, expect } from 'vitest'
import { detectSections, anySection, NO_SECTIONS } from './wallaceRouter'
import { renderWallaceData, type WallaceData } from './wallaceContext'

describe('detectSections — router de contexto perezoso', () => {
  it('pregunta teórica → NINGUNA sección (no toca la DB)', () => {
    const s = detectSections(['¿Qué es el RPE y para qué sirve?'])
    expect(s).toEqual(NO_SECTIONS)
    expect(anySection(s)).toBe(false)
  })

  it('"¿cómo hago X?" no dispara nutrición (falso positivo de "como")', () => {
    expect(detectSections(['¿Cómo hago el peso muerto?']).nutrition).toBe(false)
  })

  it('rutinas: "revisa mi rutina" / "qué me toca hoy"', () => {
    expect(detectSections(['¿Puedes revisar mi rutina de empuje?']).routines).toBe(true)
    expect(detectSections(['¿Qué me toca entrenar hoy?']).routines).toBe(true)
  })

  it('sesiones: historial/volumen/progreso', () => {
    expect(detectSections(['¿Cuánto volumen hice esta semana?']).sessions).toBe(true)
    expect(detectSections(['¿Cómo va mi progreso?']).sessions).toBe(true)
  })

  it('sesiones: los casos REALES que se escaparon (pasado sin decir "sesión")', () => {
    // Conversación real de Tavo: hablaba de una sesión pasada diciendo "rutina".
    expect(detectSections(['Hola, ¿cómo fue mi última rutina de pierna?']).sessions).toBe(true)
    expect(detectSections(['Pero hice esa rutina unos días atrás, ¿puedes ver mis pesos?']).sessions).toBe(true)
    expect(detectSections(['¿Con cuánto hice la sentadilla ayer?']).sessions).toBe(true)
  })

  it('récords: PR/1RM/marca (progreso también los carga)', () => {
    expect(detectSections(['¿Cuál es mi 1RM de banca?']).records).toBe(true)
    expect(detectSections(['¿Cómo va mi progreso?']).records).toBe(true)
  })

  it('nutrición: comidas/calorías/proteína/dieta', () => {
    expect(detectSections(['¿Cuántas calorías comí ayer?']).nutrition).toBe(true)
    expect(detectSections(['¿Me alcanza la proteína?']).nutrition).toBe(true)
    expect(detectSections(['Quiero bajar de peso, ¿qué dieta me recomiendas?']).nutrition).toBe(true)
  })

  it('coach: también enciende rutinas (las asignadas viven ahí)', () => {
    const s = detectSections(['¿Qué opinas de lo que me mandó mi coach?'])
    expect(s.coach).toBe(true)
    expect(s.routines).toBe(true)
  })

  it('seguimiento hereda el tema de mensajes anteriores (ventana 3)', () => {
    const s = detectSections(['¿Cuál es mi récord de sentadilla?', 'ok', '¿y cómo lo mejoro?'])
    expect(s.records).toBe(true)
  })

  it('acentos y mayúsculas no importan', () => {
    expect(detectSections(['¿CUÁNTAS CALORÍAS LLEVO HOY?']).nutrition).toBe(true)
    expect(detectSections(['revisa mi RUTINA']).routines).toBe(true)
  })

  it('inglés: rutinas / sesiones / récords / nutrición / coach', () => {
    expect(detectSections(['Can you review my workout plan?']).routines).toBe(true)
    expect(detectSections(['How was my last leg session?']).sessions).toBe(true)
    expect(detectSections(['I trained yesterday, can you see my weights?']).sessions).toBe(true)
    expect(detectSections(['What is my personal best on bench?']).records).toBe(true)
    expect(detectSections(['How much protein should I eat to lose weight?']).nutrition).toBe(true)
    const s = detectSections(['What do you think of what my trainer assigned me?'])
    expect(s.coach).toBe(true)
    expect(s.routines).toBe(true)
  })

  it('inglés: falsos positivos controlados (fatigue ≠ fat, creatine sí es nutrición)', () => {
    expect(detectSections(['I feel a lot of fatigue lately, is that normal?']).nutrition).toBe(false)
    expect(detectSections(['Should I take creatine every day?']).nutrition).toBe(true)
  })
})

describe('renderWallaceData — render por secciones', () => {
  const base: WallaceData = {
    profile: { weightKg: 80, heightCm: 178, bodyFat: null },
    routines: [{ name: 'Push', exercises: ['Press de Banca con Barra 4×8'], fromCoach: false }],
    recentSessions: [{
      date: '2026-07-18', name: 'Push', volume: 5400, sets: 18,
      notes: 'me costó la última serie',
      exercises: ['Press de Banca con Barra: 100kg×8, 100kg×8, 105kg×6'],
    }],
    prs: [{ name: 'Press de Banca con Barra', weightKg: 100, reps: 5, e1RM: 116 }],
    nutrition: {
      goal: { calories: 3078, protein: 171, carbs: 405, fat: 86, byCoach: true },
      days: [{ date: '2026-07-19', kcal: 1371, protein: 68, carbs: 142, fat: 59, items: 5, sample: ['Muffins'] }],
      missingDays: ['2026-07-17', '2026-07-16'],
      topFoods: [{ name: 'Pan con huevos', timesUsed: 12, category: 'breakfast', protein: 20, carbs: 30, fat: 15, kcal: 335 }],
    },
    coachAssignments: [{ name: 'Full Body', weekdays: [1, 3, 5], note: 'técnica primero' }],
    customExerciseCount: 0,
    sections: { routines: true, sessions: true, records: true, nutrition: true, coach: true },
  }

  it('con todo cargado renderiza todas las secciones + marca del coach', () => {
    const out = renderWallaceData(base)
    expect(out).toContain('Rutinas del usuario')
    expect(out).toContain('Últimas sesiones')
    // El detalle por ejercicio con pesos reales va en el prompt.
    expect(out).toContain('Press de Banca con Barra: 100kg×8, 100kg×8, 105kg×6')
    expect(out).toContain('Récords personales')
    expect(out).toContain('Alimentación (últimos 14 días)')
    expect(out).toContain('fijada por su coach')
    // v3: comentarios de sesión, días sin registro y comidas repetidas.
    expect(out).toContain('me costó la última serie')
    expect(out).toContain('Días SIN registro de comidas: 2026-07-17, 2026-07-16')
    expect(out).toContain('Pan con huevos (12×, breakfast): P20 C30 G15 ≈ 335 kcal')
    expect(out).toContain('Full Body (Lu/Mi/Vi)')
    expect(out).toContain('técnica primero')
    expect(out).not.toContain('no se cargaron en este turno')
  })

  it('secciones no cargadas NO se renderizan y se listan como disponibles', () => {
    const out = renderWallaceData({ ...base, sections: NO_SECTIONS })
    expect(out).not.toContain('Rutinas del usuario')
    expect(out).not.toContain('Alimentación')
    expect(out).toContain('Físico: 178cm · 80kg')
    expect(out).toContain('no se cargaron en este turno')
    expect(out).toContain('rutinas, sesiones de entrenamiento, récords, alimentación')
  })

  it('rutina del coach lleva la advertencia de no modificarla', () => {
    const withCoach = {
      ...base,
      routines: [{ name: 'Full Body', exercises: ['Sentadillas con Barra 3×8'], fromCoach: true }],
    }
    expect(renderWallaceData(withCoach)).toContain('[asignada por su coach')
  })
})
