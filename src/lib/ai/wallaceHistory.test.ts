import { describe, it, expect } from 'vitest'
import { createSupabaseMock } from '@/test/supabaseMock'
import {
  saveWallaceExchange, pruneWallaceChats, loadWallaceHistory, clearWallaceHistory,
  WALLACE_MSG_MAX,
} from './wallaceHistory'

describe('saveWallaceExchange', () => {
  it('inserta el par user+assistant acotado al uid y recortado a 4000', async () => {
    const db = createSupabaseMock()
    await saveWallaceExchange(db, 'me', '  ¿Cuánto descanso?  ', 'x'.repeat(WALLACE_MSG_MAX + 500))
    const ins = db.find('wallace_chats', 'insert')!
    const rows = ins.payload as { user_id: string; role: string; content: string; created_at: string }[]
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ user_id: 'me', role: 'user', content: '¿Cuánto descanso?' })
    expect(rows[1].role).toBe('assistant')
    expect(rows[1].content.length).toBe(WALLACE_MSG_MAX)
    // El user va con created_at ANTERIOR al assistant (orden estable al releer).
    expect(rows[0].created_at < rows[1].created_at).toBe(true)
  })

  it('respuesta vacía (stream cortado sin texto) → guarda solo la pregunta', async () => {
    const db = createSupabaseMock()
    await saveWallaceExchange(db, 'me', 'hola', '   ')
    const rows = db.find('wallace_chats', 'insert')!.payload as { role: string }[]
    expect(rows).toHaveLength(1)
    expect(rows[0].role).toBe('user')
  })

  it('nada que guardar → no toca la DB', async () => {
    const db = createSupabaseMock()
    await saveWallaceExchange(db, 'me', '  ', '')
    expect(db.calls).toHaveLength(0)
  })
})

describe('pruneWallaceChats (retención)', () => {
  it('borra SOLO los ids que sobran, acotado al uid', async () => {
    const db = createSupabaseMock(q => {
      if (q.table === 'wallace_chats' && q.op === 'select') return { data: [{ id: 'old1' }, { id: 'old2' }] }
      return {}
    })
    await pruneWallaceChats(db, 'me')
    const del = db.find('wallace_chats', 'delete')!
    expect(del.filters.user_id).toBe('me')
    expect(del.filters.id).toEqual(['old1', 'old2'])
  })

  it('sin excedente → no borra nada', async () => {
    const db = createSupabaseMock(() => ({ data: [] }))
    await pruneWallaceChats(db, 'me')
    expect(db.find('wallace_chats', 'delete')).toBeUndefined()
  })
})

describe('loadWallaceHistory', () => {
  it('devuelve viejo→nuevo, filtra roles/contenidos raros y acota al uid', async () => {
    const db = createSupabaseMock(() => ({
      // La DB entrega DESC (más nuevo primero).
      data: [
        { role: 'assistant', content: 'respuesta', created_at: '2' },
        { role: 'user', content: 'pregunta', created_at: '1' },
        { role: 'system', content: 'hack', created_at: '0' },
        { role: 'user', content: '', created_at: '0' },
      ],
    }))
    const out = await loadWallaceHistory(db, 'me')
    expect(out).toEqual([
      { role: 'user', content: 'pregunta' },
      { role: 'assistant', content: 'respuesta' },
    ])
    expect(db.find('wallace_chats', 'select')!.filters.user_id).toBe('me')
  })

  it('error de DB → [] (el chat abre igual)', async () => {
    const db = createSupabaseMock(() => ({ error: { message: 'boom' } }))
    expect(await loadWallaceHistory(db, 'me')).toEqual([])
  })
})

describe('clearWallaceHistory', () => {
  it('borra todo lo del uid y reporta ok', async () => {
    const db = createSupabaseMock()
    expect(await clearWallaceHistory(db, 'me')).toBe(true)
    expect(db.find('wallace_chats', 'delete')!.filters.user_id).toBe('me')
  })

  it('error → false', async () => {
    const db = createSupabaseMock(() => ({ error: { message: 'boom' } }))
    expect(await clearWallaceHistory(db, 'me')).toBe(false)
  })
})
