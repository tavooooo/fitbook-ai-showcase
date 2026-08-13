// Extracto de `src/lib/search.ts` de FitBook: solo la normalización de texto,
// que es lo único que `wallaceRouter` necesita. El buscador de ejercicios
// completo (escalones de relevancia, distancia de edición) queda fuera de este
// showcase.
export function foldText(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}
