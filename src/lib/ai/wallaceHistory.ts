// Historial del chat de Wallace (tabla wallace_chats, migración 010).
// Guardado: al TERMINAR cada respuesta, la ruta del chat persiste el par
// pregunta+respuesta y poda lo viejo (retención: últimos WALLACE_KEEP
// mensajes por usuario — el gasto queda acotado para siempre).
// Carga: la página del coach lee los últimos WALLACE_LOAD para sembrar el
// chat, así Wallace "recuerda" conversaciones anteriores entre sesiones.
//
// Recibe el admin client por parámetro (la tabla es RLS service-role-only) y
// SIEMPRE acota por user_id de la sesión (patrón IDOR). Todo falla en
// silencio: perder un guardado de historial jamás rompe el chat.

export const WALLACE_KEEP = 100  // retención por usuario (poda al guardar)
export const WALLACE_LOAD = 30   // mensajes que se cargan al abrir el chat
export const WALLACE_MSG_MAX = 4000

export interface ChatMessage { role: 'user' | 'assistant'; content: string }

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Persiste el par pregunta del usuario + respuesta de Wallace y poda. */
export async function saveWallaceExchange(
  admin: any,
  userId: string,
  userText: string,
  assistantText: string,
): Promise<void> {
  try {
    const rows: { user_id: string; role: string; content: string; created_at: string }[] = []
    const u = userText.trim().slice(0, WALLACE_MSG_MAX)
    const a = assistantText.trim().slice(0, WALLACE_MSG_MAX)
    // created_at explícito con 1s de separación: dos filas del mismo insert
    // comparten now() y el orden del hilo quedaría al azar al releer.
    if (u) rows.push({ user_id: userId, role: 'user', content: u, created_at: new Date(Date.now() - 1000).toISOString() })
    if (a) rows.push({ user_id: userId, role: 'assistant', content: a, created_at: new Date().toISOString() })
    if (!rows.length) return
    await admin.from('wallace_chats').insert(rows)
    await pruneWallaceChats(admin, userId)
  } catch { /* el historial nunca rompe el chat */ }
}

/** Retención: borra todo lo que quede DESPUÉS de los WALLACE_KEEP más nuevos. */
export async function pruneWallaceChats(admin: any, userId: string): Promise<void> {
  try {
    const { data } = await admin
      .from('wallace_chats')
      .select('id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(WALLACE_KEEP, WALLACE_KEEP + 199)
    const ids = ((data ?? []) as { id: string }[]).map(r => r.id)
    if (!ids.length) return
    await admin.from('wallace_chats').delete().eq('user_id', userId).in('id', ids)
  } catch { /* la poda se reintenta sola en el próximo guardado */ }
}

/** Últimos WALLACE_LOAD mensajes en orden de conversación (viejo → nuevo). */
export async function loadWallaceHistory(admin: any, userId: string): Promise<ChatMessage[]> {
  try {
    const { data } = await admin
      .from('wallace_chats')
      .select('role, content, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(WALLACE_LOAD)
    return ((data ?? []) as { role: string; content: string }[])
      .reverse()
      .filter(r => (r.role === 'user' || r.role === 'assistant') && r.content)
      .map(r => ({ role: r.role as 'user' | 'assistant', content: r.content }))
  } catch {
    return []
  }
}

/** Borra TODO el historial del usuario (botón "borrar conversación"). */
export async function clearWallaceHistory(admin: any, userId: string): Promise<boolean> {
  try {
    const { error } = await admin.from('wallace_chats').delete().eq('user_id', userId)
    return !error
  } catch {
    return false
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
