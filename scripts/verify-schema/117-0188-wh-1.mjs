import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[WH-1] 웹훅 서명 키 (0188 / §3.10 [보강 WH-1])')
  {
    const hookPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [hookPage, wsId, randomUUID()],
    )
    const put = `INSERT INTO page_webhook (id, workspace_id, page_id, url_sealed, url_hint, created_by, sign_sealed, sign_created_at)
                 VALUES ($1, $2, $3, '\\x01'::bytea, 'h', $4, $5, $6)`
    await client.query(put, [randomUUID(), wsId, hookPage, userId, null, null])
    await client.query(put, [randomUUID(), wsId, hookPage, userId, Buffer.from([1, 2, 3]), new Date()])
    ok('웹훅 둘(서명 없음 · 서명 키 있음) — 정상 경로가 통과한다')
    for (const [label, params] of [
      ['★ 서명 키만 있고 만든 날이 없다', [randomUUID(), wsId, hookPage, userId, Buffer.from([1]), null]],
      ['★ 만든 날만 있고 서명 키가 없다', [randomUUID(), wsId, hookPage, userId, null, new Date()]],
    ]) {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === 'ck_page_webhook_sign_pair') ok(`${label} — ck_page_webhook_sign_pair 가 거부함 (${e.code})`)
        else fail(`${label} — ck_page_webhook_sign_pair 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
  }

  // 0191 — automation_event.actor_user_id: 값 슬롯 actor 의 출처(VS-1). NULL 가능 · 사용자 FK ON DELETE SET NULL · FK 칼럼 부분 색인
  {
    const col = (await client.query(
      `SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'automation_event' AND column_name = 'actor_user_id'`,
    )).rows[0]
    if (col?.data_type === 'uuid' && col.is_nullable === 'YES') ok('automation_event.actor_user_id — uuid NULL (0191)')
    else fail(`automation_event.actor_user_id 가 다르다: ${JSON.stringify(col)}`)
    const fk = (await client.query(
      `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
        WHERE c.conrelid = 'automation_event'::regclass AND c.contype = 'f' AND pg_get_constraintdef(c.oid) LIKE '%(actor_user_id)%'`,
    )).rows[0]?.def ?? ''
    if (/REFERENCES "user"\(id\) ON DELETE SET NULL/.test(fk)) ok('actor_user_id → "user"(id) ON DELETE SET NULL (0191)')
    else fail(`actor_user_id 의 FK 가 다르다: ${fk}`)
    const idx = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_automation_event_actor'`)).rows[0]?.indexdef ?? ''
    if (idx.includes('(actor_user_id)') && idx.includes('actor_user_id IS NOT NULL')) ok('ix_automation_event_actor — FK 칼럼의 부분 색인(0191)')
    else fail(`ix_automation_event_actor 가 다르다: ${idx}`)
  }

  // 0193 — 웹훅 시험 보내기의 속도 제한 칼럼 · 배달 기록 색인(WH-2)
  {
    const col = (await client.query(
      `SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'page_webhook' AND column_name = 'last_test_at'`,
    )).rows[0]
    if (col?.data_type === 'timestamp with time zone' && col.is_nullable === 'YES') ok('page_webhook.last_test_at — timestamptz NULL (0193)')
    else fail(`page_webhook.last_test_at 가 다르다: ${JSON.stringify(col)}`)
    const idx = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_webhook_delivery_history'`)).rows[0]?.indexdef ?? ''
    if (idx.includes('(webhook_id, created_at DESC, id DESC)')) ok('ix_webhook_delivery_history — (webhook_id, created_at DESC, id DESC) (0193)')
    else fail(`ix_webhook_delivery_history 가 다르다: ${idx}`)
  }
}
