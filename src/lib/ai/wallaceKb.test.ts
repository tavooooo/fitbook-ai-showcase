import { describe, it, expect } from 'vitest'
import { parseWkml, retrieveFromArticles, renderKbContext } from './wallaceKb'

const XML = `<?xml version="1.0"?>
<kb version="1.0" agent="Wallace" lang="es">
<section id="entrenamiento" weight="30" title="Entrenamiento basado en evidencia">
  <article id="ent-012" level="aplicado" tags="hipertrofia, volumen, series, MEV, MRV">
    <title>Volumen de entrenamiento para hipertrofia</title>
    <tldr>10-20 series semanales por grupo muscular es el rango típico.</tldr>
    <body>El volumen es el principal driver de hipertrofia dentro de un rango.</body>
    <coach>Hazlo simple: sube series poco a poco.</coach>
    <evidence>Schoenfeld et al.; consenso de volumen semanal.</evidence>
  </article>
  <article id="ent-020" level="aplicado" tags="descanso, recuperacion, sueño">
    <title>Descanso entre series</title>
    <tldr>2-3 min en básicos pesados; 60-90s en aislamientos.</tldr>
    <body>Descansos más largos mantienen la fuerza serie a serie.</body>
    <coach>No tengas prisa entre series pesadas.</coach>
    <evidence>ACSM; revisiones de descanso inter-serie.</evidence>
  </article>
</section>
<section id="nutricion" weight="25" title="Nutrición basada en evidencia">
  <article id="nut-003" level="fundamento" tags="proteina, gramos, kg, masa muscular">
    <title>Proteína diaria</title>
    <tldr>1.6-2.2 g/kg/día para maximizar la síntesis proteica.</tldr>
    <body>Repartir la proteína en varias comidas ayuda.</body>
    <coach>Apunta a ~2 g por kilo si buscas músculo.</coach>
    <evidence>Morton et al. 2018; meta-análisis de proteína.</evidence>
  </article>
</section>
</kb>`

describe('parseWkml', () => {
  it('extrae los 3 artículos con todos sus campos y sección', () => {
    const arts = parseWkml(XML)
    expect(arts).toHaveLength(3)
    const a = arts.find(x => x.id === 'ent-012')!
    expect(a.section).toBe('Entrenamiento basado en evidencia')
    expect(a.tags).toContain('hipertrofia')
    expect(a.title).toBe('Volumen de entrenamiento para hipertrofia')
    expect(a.tldr).toMatch(/10-20 series/)
    expect(a.evidence).toMatch(/Schoenfeld/)
  })
})

describe('retrieveFromArticles', () => {
  const arts = parseWkml(XML)

  it('recupera por tag/tema (hipertrofia → artículo de volumen)', () => {
    const r = retrieveFromArticles(arts, '¿cuánto volumen para hipertrofia?', 4)
    expect(r[0].id).toBe('ent-012')
  })

  it('recupera el de proteína al preguntar por gramos de proteína', () => {
    const r = retrieveFromArticles(arts, '¿cuántos gramos de proteína por kg necesito?', 4)
    expect(r[0].id).toBe('nut-003')
  })

  it('devuelve vacío cuando nada supera el umbral (tema no cubierto)', () => {
    expect(retrieveFromArticles(arts, 'consejos de yoga y meditación zen', 4)).toEqual([])
  })

  it('ignora consultas triviales (solo stopwords)', () => {
    expect(retrieveFromArticles(arts, 'hola dime que hay', 4)).toEqual([])
  })

  // La KB está en español pero Wallace también atiende en inglés: el glosario
  // EN→ES traduce la BÚSQUEDA (la respuesta sale en el idioma del usuario).
  it('inglés: "protein per kg" recupera el artículo de proteína', () => {
    const r = retrieveFromArticles(arts, 'how many grams of protein per kg do I need?', 4)
    expect(r[0].id).toBe('nut-003')
  })

  it('inglés: "volume for hypertrophy" recupera el artículo de volumen', () => {
    const r = retrieveFromArticles(arts, 'how much volume for hypertrophy should I do?', 4)
    expect(r[0].id).toBe('ent-012')
  })

  it('inglés: "rest between sets" recupera el artículo de descanso', () => {
    const r = retrieveFromArticles(arts, 'how long should I rest between sets?', 4)
    expect(r[0].id).toBe('ent-020')
  })

  it('inglés: tema no cubierto sigue devolviendo vacío', () => {
    expect(retrieveFromArticles(arts, 'tips for swimming freestyle technique in open water', 4)).toEqual([])
  })
})

describe('renderKbContext', () => {
  it('incluye la referencia (evidence) para poder citarla', () => {
    const arts = parseWkml(XML)
    const out = renderKbContext([arts[0]])
    expect(out).toMatch(/Referencia: Schoenfeld/)
    expect(out).toMatch(/Volumen de entrenamiento/)
  })

  it('vacío si no hay artículos', () => {
    expect(renderKbContext([])).toBe('')
  })
})
