/**
 * 기기의 저장소에 쓰는 일은 커밋까지 기다린다 — FX-25 (F-12-04 · F-05-04 · 정본 §3.7 [보강 FX-25])
 *
 * 요청의 성공(`onsuccess`)과 트랜잭션의 커밋(`oncomplete`) 사이에 문서가 사라지면 브라우저가 쓰기를 취소한다. 저장했다고 답하자마자 숨은
 * 틀을 내리면 받은 사본이 남지 않았다. 여기의 가짜 IndexedDB 는 커밋을 늦추고(또는 취소하고), 답이 그보다 먼저 오지 않는지 본다.
 *
 *   ① ★ 사본 저장소의 모든 쓰기가 커밋 뒤에 답한다
 *   ② ★ 못 보낸 편집의 저장소도 — 쓰기 · 지우기 · 읽었던 그대로일 때만 바꾸기
 *   ③ ★ 커밋에서 취소되면(할당량 초과) 저장했다고 답하지 않는다
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { openPendingEditStore } from '../collab/pending-store.ts'
import { deletePendingEdits, replacePendingIf } from './offline-pending.ts'
import { offlineRecord, openOfflineStore } from './offline-store.ts'

const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const PAGE = '33333333-3333-4333-8333-333333333333'
const KEY = `${USER}:${PAGE}`

type Tx = { readonly mode: string; state: 'active' | 'committed' | 'aborted' }
type Rows = Map<string, Record<string, unknown>>
type Range = { readonly lower: string; readonly upper: string }

/** 커밋이 마지막 요청의 성공보다 20ms 늦은 IndexedDB. `abort` 면 커밋 대신 취소한다. */
function fakeIndexedDb(options: { readonly abort?: boolean } = {}) {
  const databases = new Map<string, Map<string, Rows>>()
  const writes: Tx[] = []

  const transaction = (stores: Map<string, Rows>, name: string, mode: string) => {
    const record: Tx = { mode, state: 'active' }
    if (mode === 'readwrite') writes.push(record)
    const tx = { error: null as Error | null, oncomplete: null as (() => void) | null, onabort: null as (() => void) | null, objectStore: () => store }
    let open = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (): void => {
      if (open > 0 || record.state !== 'active') return
      if (options.abort === true && mode === 'readwrite') {
        record.state = 'aborted'
        tx.error = new Error('QuotaExceededError')
        tx.onabort?.()
      } else {
        record.state = 'committed'
        tx.oncomplete?.()
      }
    }
    const run = <T>(work: () => T) => {
      assert.equal(record.state, 'active', '끝난 트랜잭션에 요청했다')
      if (timer !== null) clearTimeout(timer)
      open += 1
      const req = { result: undefined as T | undefined, error: null, onsuccess: null as (() => void) | null, onerror: null }
      setTimeout(() => {
        req.result = work()
        open -= 1
        req.onsuccess?.()
        timer = setTimeout(finish, 20)
      }, 0)
      return req
    }
    const rows = stores.get(name)
    assert.ok(rows, `저장소가 없다: ${name}`)
    const inside = (key: string, range: Range): boolean => key >= range.lower && key <= range.upper
    const store = {
      transaction: tx,
      get: (key: string) => run(() => rows.get(key)),
      put: (row: Record<string, unknown>) => run(() => void rows.set(String(row.key), row)),
      delete: (key: string | Range) =>
        run(() => {
          for (const k of [...rows.keys()]) if (typeof key === 'string' ? k === key : inside(k, key)) rows.delete(k)
        }),
      count: (range: Range) => run(() => [...rows.keys()].filter((k) => inside(k, range)).length),
      getAll: (range: Range) => run(() => [...rows].filter(([k]) => inside(k, range)).map(([, row]) => row)),
    }
    timer = setTimeout(finish, 20)
    return tx
  }

  const indexedDB = {
    open(name: string) {
      const stores = databases.get(name) ?? new Map<string, Rows>()
      databases.set(name, stores)
      const db = {
        objectStoreNames: { contains: (s: string) => stores.has(s) },
        createObjectStore: (s: string) => void stores.set(s, new Map()),
        transaction: (s: string, mode: string) => transaction(stores, s, mode),
        close: () => undefined,
      }
      const req = { result: db, error: null, onupgradeneeded: null as (() => void) | null, onsuccess: null as (() => void) | null, onerror: null, onblocked: null }
      setTimeout(() => {
        req.onupgradeneeded?.()
        req.onsuccess?.()
      }, 0)
      return req
    },
  }
  return { indexedDB, writes }
}

/** 가짜를 끼우고 돈다 — `settled` 는 지금까지의 쓰기가 모두 커밋됐는가. */
async function withFake(options: { readonly abort?: boolean }, run: (settled: (name: string) => void) => Promise<void>): Promise<void> {
  const fake = fakeIndexedDb(options)
  const scope = globalThis as { indexedDB?: unknown; IDBKeyRange?: unknown }
  const before = { indexedDB: scope.indexedDB, IDBKeyRange: scope.IDBKeyRange }
  scope.indexedDB = fake.indexedDB
  scope.IDBKeyRange = { bound: (lower: string, upper: string): Range => ({ lower, upper }) }
  let seen = 0
  try {
    await run((name) => {
      assert.ok(fake.writes.length > seen, `${name} — 쓰지 않았다`)
      seen = fake.writes.length
      assert.deepEqual(fake.writes.map((w) => w.state), fake.writes.map(() => 'committed'), `${name} — 커밋 전에 답했다`)
    })
  } finally {
    scope.indexedDB = before.indexedDB
    scope.IDBKeyRange = before.IDBKeyRange
  }
}

const record = () =>
  offlineRecord(
    { pageId: PAGE, title: '여행 계획', icon: null, cover: null, seq: '1', state: Buffer.from([1, 2, 3]).toString('base64') },
    { userId: USER, workspaceId: WS, reason: 'recent', now: 1000, previous: null },
  )

test('★ 사본 저장소의 쓰기는 커밋된 뒤에 답한다', async () => {
  await withFake({}, async (settled) => {
    const store = await openOfflineStore()
    assert.ok(store)
    await store.put(record())
    settled('put')
    assert.equal((await store.get(USER, PAGE))?.title, '여행 계획')
    await store.changeReasons(USER, PAGE, { add: ['favorited'], drop: [] }, false)
    settled('changeReasons')
    await store.updateState(USER, PAGE, new Uint8Array([4]))
    settled('updateState')
    await store.replace(USER, PAGE, (current) => ({ ...current, title: '새 제목' }))
    settled('replace')
    await store.release(USER, PAGE, 'recent')
    settled('release')
    assert.deepEqual((await store.get(USER, PAGE))?.reasons, ['favorited'])
    await store.remove(USER, PAGE)
    settled('remove')
    await store.setAutoDownload(USER, { favorites: true, recent: false })
    settled('setAutoDownload')
    await store.markUser(USER)
    settled('markUser')
    await store.put(record())
    assert.equal(await store.clear(USER), 1)
    settled('clear')
    assert.equal(await store.count(USER), 0)
    assert.equal(await store.lastUser(), null)
  })
})

test('★ 못 보낸 편집의 쓰기 · 지우기도 커밋된 뒤에 답한다', async () => {
  await withFake({}, async (settled) => {
    const store = await openPendingEditStore()
    assert.equal(store.durable, true)
    await store.write(KEY, new Uint8Array([1]))
    settled('write')
    assert.deepEqual(await store.read(KEY), new Uint8Array([1]))
    assert.equal(await replacePendingIf(KEY, new Uint8Array([9]), null), false)
    assert.equal(await replacePendingIf(KEY, new Uint8Array([1]), new Uint8Array([2])), true)
    settled('replacePendingIf')
    await deletePendingEdits(USER, [PAGE])
    settled('deletePendingEdits')
    assert.equal(await store.read(KEY), null)
    await store.write(KEY, new Uint8Array([3]))
    await deletePendingEdits(USER, 'all')
    settled('deletePendingEdits(all)')
    await store.write(KEY, null)
    settled('write(null)')
  })
})

test('★ 커밋에서 취소되면(할당량 초과) 저장했다고 답하지 않는다', async () => {
  await withFake({ abort: true }, async () => {
    const store = await openOfflineStore()
    assert.ok(store)
    await assert.rejects(store.put(record()), /QuotaExceededError/)
    const pending = await openPendingEditStore()
    await assert.rejects(pending.write(KEY, new Uint8Array([1])), /QuotaExceededError/)
  })
})
