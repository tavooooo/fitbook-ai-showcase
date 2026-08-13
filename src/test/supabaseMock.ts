// Harness de mock para el cliente de Supabase en tests de Server Actions.
//
// Las acciones del servidor (`'use server'`) encadenan queries como
//   supabase.from('tabla').select('col').eq('id', x).eq('user_id', u).maybeSingle()
// y a veces se `await`ean a mitad de la cadena (insert/update/delete). Este
// harness devuelve un "query builder" falso donde CADA método de cadena
// devuelve el mismo builder (thenable), así se puede encadenar y esperar en
// cualquier punto. El resultado de cada query lo decide un `resolve(query)`
// que provee el test, y todas las queries quedan registradas en `.calls` para
// poder afirmar sobre ellas (p. ej. "¿se filtró por user_id?", "¿se borró la
// sesión huérfana?").

import { vi } from 'vitest'

export type QueryOp = 'select' | 'insert' | 'update' | 'delete' | 'upsert'

export interface QueryRecord {
  table: string
  op: QueryOp
  // Filtros aplicados por .eq() / .in() — clave = columna, valor = lo pasado.
  filters: Record<string, unknown>
  // Payload de insert()/update().
  payload?: unknown
  // Columnas pedidas en .select('...'). Importa cuando una acción reintenta la
  // misma consulta con menos columnas porque una migración no ha corrido.
  columns?: string
  // true si se cerró con .single()/.maybeSingle().
  single: boolean
  // Traza ordenada de métodos (para depurar y afirmaciones finas).
  methods: string[]
}

export interface QueryResult {
  data?: unknown
  error?: unknown
  // Para queries con { count: 'exact', head: true }.
  count?: number
}

export type Resolver = (q: QueryRecord) => QueryResult

/** Una operación sobre Storage (subir o borrar un archivo). El `path` es lo
 *  interesante en las aserciones: es lo único que separa "mi avatar" del de
 *  otro. */
export interface StorageRecord {
  bucket: string
  op: 'upload' | 'remove'
  path: string
  contentType?: string
  bytes?: number
}

export interface SupabaseMock {
  from: (table: string) => unknown
  calls: QueryRecord[]
  // Azúcar: todas las queries a una tabla, en orden.
  callsTo: (table: string) => QueryRecord[]
  // Azúcar: primera query que coincide table+op.
  find: (table: string, op: QueryOp) => QueryRecord | undefined
  // Storage: mismas aserciones, otra superficie.
  storage: { from: (bucket: string) => unknown }
  storageCalls: StorageRecord[]
}

// Crea un cliente Supabase falso. `resolve` recibe cada query y devuelve
// `{ data, error }`; lo que no devuelva se rellena con null (como Supabase).
export function createSupabaseMock(resolve: Resolver = () => ({})): SupabaseMock {
  const calls: QueryRecord[] = []

  function from(table: string) {
    const rec: QueryRecord = { table, op: 'select', filters: {}, single: false, methods: [] }
    calls.push(rec)

    const settle = (): QueryResult => {
      const r = resolve(rec)
      return { data: r.data ?? null, error: r.error ?? null, count: r.count }
    }

    // Los métodos de cadena aceptan los mismos args que supabase-js pero solo
    // guardan lo que el harness necesita para las aserciones; los args extra
    // (op/val de filtros posicionales, opts de order, n de limit) se ignoran a
    // propósito y por eso no se declaran (evita ruido de "arg sin usar").
    const builder: Record<string, unknown> = {
      select(cols?: string) { if (typeof cols === 'string') rec.columns = cols; rec.methods.push('select'); return builder },
      insert(payload: unknown) { rec.op = 'insert'; rec.payload = payload; rec.methods.push('insert'); return builder },
      upsert(payload: unknown) { rec.op = 'upsert'; rec.payload = payload; rec.methods.push('upsert'); return builder },
      update(payload: unknown) { rec.op = 'update'; rec.payload = payload; rec.methods.push('update'); return builder },
      delete() { rec.op = 'delete'; rec.methods.push('delete'); return builder },
      eq(col: string, val: unknown) { rec.filters[col] = val; rec.methods.push(`eq:${col}`); return builder },
      neq(col: string) { rec.methods.push(`neq:${col}`); return builder },
      in(col: string, vals: unknown[]) { rec.filters[col] = vals; rec.methods.push(`in:${col}`); return builder },
      is(col: string) { rec.methods.push(`is:${col}`); return builder },
      not(col: string) { rec.methods.push(`not:${col}`); return builder },
      lt(col: string) { rec.methods.push(`lt:${col}`); return builder },
      lte(col: string) { rec.methods.push(`lte:${col}`); return builder },
      gt(col: string) { rec.methods.push(`gt:${col}`); return builder },
      gte(col: string) { rec.methods.push(`gte:${col}`); return builder },
      ilike(col: string, val: unknown) { rec.filters[col] = val; rec.methods.push(`ilike:${col}`); return builder },
      or(expr: string) { rec.methods.push(`or:${expr}`); return builder },
      order() { rec.methods.push('order'); return builder },
      limit() { rec.methods.push('limit'); return builder },
      range() { rec.methods.push('range'); return builder },
      maybeSingle() { rec.single = true; return Promise.resolve(settle()) },
      single() { rec.single = true; return Promise.resolve(settle()) },
      // Thenable: permite `await supabase.from(...).insert(...)` (sin .single()).
      then(onF: (v: QueryResult) => unknown, onR?: (e: unknown) => unknown) {
        return Promise.resolve(settle()).then(onF, onR)
      },
    }
    return builder
  }

  // Storage falso. Solo lo que usan las acciones de avatar: subir con upsert,
  // pedir la URL pública y borrar. El `resolve` del test puede devolver un
  // error para la subida mirando `q.table === 'storage'`.
  const storageCalls: StorageRecord[] = []
  function storageFrom(bucket: string) {
    return {
      upload(path: string, body: unknown, opts?: { contentType?: string }) {
        storageCalls.push({
          bucket, op: 'upload', path, contentType: opts?.contentType,
          bytes: body instanceof Uint8Array ? body.length : undefined,
        })
        const r = resolve({ table: 'storage', op: 'insert', filters: { path }, single: false, methods: ['upload'] })
        return Promise.resolve({ data: r.error ? null : { path }, error: r.error ?? null })
      },
      getPublicUrl(path: string) {
        return { data: { publicUrl: `https://cdn.test/${bucket}/${path}` } }
      },
      remove(paths: string[]) {
        for (const p of paths) storageCalls.push({ bucket, op: 'remove', path: p })
        // `.catch()` en la acción: hace falta una promesa de verdad.
        return Promise.resolve({ data: null, error: null })
      },
    }
  }

  return {
    from,
    calls,
    callsTo: (table: string) => calls.filter(c => c.table === table),
    find: (table: string, op: QueryOp) => calls.find(c => c.table === table && c.op === op),
    storage: { from: storageFrom },
    storageCalls,
  }
}

// Cliente de auth falso (el de `createClient()`): resuelve auth.getUser().
export function createAuthMock(user: { id: string } | null) {
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user }, error: null })),
    },
  }
}

// Cliente combinado: auth.getUser() + query builder. Para acciones que usan el
// MISMO cliente (`createClient()`) tanto para autenticar como para consultar
// (p. ej. src/app/routines/actions.ts).
export function createClientMock(user: { id: string } | null, resolve: Resolver = () => ({})) {
  const db = createSupabaseMock(resolve)
  return {
    auth: { getUser: vi.fn(async () => ({ data: { user }, error: null })) },
    from: db.from,
    calls: db.calls,
    callsTo: db.callsTo,
    find: db.find,
  }
}
