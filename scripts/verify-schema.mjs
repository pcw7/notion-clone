#!/usr/bin/env node
/**
 * 마이그레이션된 스키마가 정본과 일치하는지, 그리고 불변식이 실제로 막는지 확인한다.
 *
 *   npm run db:verify:schema
 *
 * "테이블이 생겼다"가 아니라 "제약이 실제로 거부하는가"를 본다.
 * CHECK 을 걸어놓고 동작을 확인하지 않으면 걸지 않은 것과 같다.
 *
 * 이 파일은 뼈대다. 검사는 `verify-schema/<차례>-<마이그레이션>-<조각>.mjs` 하나씩이고 파일 이름의 차례로 돈다.
 * 새 검사는 가까운 파일의 모양을 따라 다음 번호로 만든다. 마이그레이션이 테이블을 더하면 `001-tables.mjs` 의 목록에도
 * 넣는다. 모두 한 트랜잭션 안에서 돌고 끝에 되돌린다.
 *
 *   npm run db:verify:schema -- 0218 sl-1   이름에 이 글이 든 검사만(사람과 워크스페이스를 만드는 `invariants` 는 늘 돈다)
 */

import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'

function loadEnv(file = '.env') {
  if (!existsSync(file)) return {}
  const out = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/i)
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return out
}

const env = { ...loadEnv(), ...process.env }
const client = new pg.Client({
  connectionString: env.DATABASE_URL ?? 'postgresql://notion:notion_dev_only@localhost:5432/notion',
  connectionTimeoutMillis: 5000,
})

let failed = false
const fail = (m) => { failed = true; console.error(`  x ${m}`) }
const ok = (m) => console.log(`  o ${m}`)

/**
 * 불변식이 거부했다고 볼 오류 코드 — 무결성 위반(23xxx: CHECK · UNIQUE · FK · NOT NULL · 트리거의 23514) · ENUM 의 모르는 값(22P02) ·
 * 트리거의 RAISE(P0001 — R3). 그 밖(42703 없는 컬럼 · 42601 문법 · 42P01 없는 표 …)은 **프로브의 오타**라 거부로 세지 않는다 — 셌더라면
 * 불변식이 없어도 통과하는 검사가 된다. 10n-25 의 스키마 반사실이 지연 프로브에서 같은 약점(42704 를 거부로 셈)을 찾았다(HANDOFF §3.3-500).
 */
const REJECTION_CODE = /^(23[0-9A-Z]{3}|22P02|P0001)$/

/** 이 쿼리는 반드시 실패해야 한다. 성공하면 제약이 없는 것이다. */
async function mustReject(label, sql, params = []) {
  await client.query('SAVEPOINT probe')
  try {
    await client.query(sql, params)
    await client.query('ROLLBACK TO SAVEPOINT probe')
    fail(`${label} — 거부되어야 하는데 통과했다`)
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT probe')
    if (REJECTION_CODE.test(String(e.code))) ok(`${label} — 거부됨 (${e.code})`)
    else fail(`${label} — 불변식이 아닌 까닭으로 떨어졌다 (${e.code} ${String(e.message).split('\n')[0]})`)
  }
}

/**
 * 그 **제약**이 거부해야 한다 — FK · 다른 CHECK 에 걸리면 그 검사는 아무것도 보지 않은 것이다(AC-0 ⑥ 의 함정). 둘 중 하나가 막아도 되면
 * `constraint` 에 이름을 여럿 준다. `code` 를 주면 SQLSTATE 까지 본다.
 */
async function rejectedBy(label, constraint, sql, params, code) {
  const names = [constraint].flat()
  await client.query('SAVEPOINT probe')
  try {
    await client.query(sql, params)
    await client.query('ROLLBACK TO SAVEPOINT probe')
    fail(`${label} — 거부되어야 하는데 통과했다`)
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT probe')
    if (names.includes(e.constraint) && (code === undefined || e.code === code)) ok(`${label} — ${e.constraint} 가 거부함 (${e.code})`)
    else fail(`${label} — ${names.join(' | ')} 가 아니라 ${e.constraint ?? '-'} ${e.code} 에 걸렸다 (${String(e.message).split('\n')[0]})`)
  }
}
const mustRejectBy = (label, constraint, sql, params = []) => rejectedBy(label, constraint, sql, params)
/** CHECK(과 같은 23514 로 말하는 트리거)의 거부. */
const mustRejectCheck = (label, constraint, sql, params = []) => rejectedBy(label, constraint, sql, params, '23514')

/** 워크스페이스 최상위의 데이터베이스 하나와 폼 뷰 — 뷰의 id 를 준다(`form_view` 행은 검사마다 다르게 넣는다). */
async function seedFormView(wsId) {
  const [dbId, dsId, viewId] = [randomUUID(), randomUUID(), randomUUID()]
  await client.query(
    `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                        ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
     VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
    [dbId, wsId, `z${randomUUID().replace(/-/g, '')}`],
  )
  await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
  await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '폼', now(), now())`, [dsId, dbId])
  await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbId, dsId])
  await client.query(
    `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
     VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
    [viewId, dbId, dsId],
  )
  return viewId
}

// 접속하기 전에 모두 읽는다 — 문법이 틀린 파일은 아무것도 돌기 전에 드러난다.
const DIR = new URL('./verify-schema/', import.meta.url)
const wanted = process.argv.slice(2)
const files = readdirSync(DIR).filter((f) => f.endsWith('.mjs')).sort()
for (const w of wanted) if (!files.some((f) => f.includes(w))) { console.error(`이름에 "${w}" 이 든 검사가 없다`); process.exit(1) }
const picked = files.filter((f) => wanted.length === 0 || f.endsWith('-invariants.mjs') || wanted.some((w) => f.includes(w)))
const checks = await Promise.all(picked.map(async (f) => (await import(new URL(f, DIR).href)).default))

try {
  await client.connect()
} catch (e) {
  console.error(`\nPostgres 접속 실패: ${e.message.split('\n')[0]}`)
  console.error('\n컨테이너가 떠 있는지 확인하세요: npm run db:up\n')
  process.exit(1)
}

try {
  await client.query('BEGIN')
  // 앞의 검사가 돌려준 것(만든 사람 · 워크스페이스)을 뒤의 검사가 받는다.
  let given = { client, ok, fail, mustReject, mustRejectBy, mustRejectCheck, seedFormView }
  for (const run of checks) given = { ...given, ...(await run(given)) }

  await client.query('ROLLBACK')
  console.log('\n  · 검증 데이터는 롤백됨 (DB 는 깨끗한 상태)')
} catch (e) {
  await client.query('ROLLBACK').catch(() => {})
  fail(`검증 중 오류: ${e.message}`)
} finally {
  await client.end()
}

console.log('')
if (failed) {
  console.error('스키마 검증 실패.\n')
  process.exit(1)
}
console.log('스키마 검증 통과 — 정본대로 반영되었고 불변식이 실제로 거부한다.\n')
