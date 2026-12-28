import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, mustReject, userId, wsId, emailId }) {
  console.log('\n[NE-1] 알림 메일 배달 — 배달 표 · 설정 표 · 5분 예약 트리거 (0182 / §3.8 [보강 NE-1] · NE-1조각)')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'rne1', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    const eventId = randomUUID()
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'automation.notified', '{}'::jsonb, now())`,
      [eventId, wsId, pageId, userId],
    )
    const put = `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at, read_at)
                 VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'comment', $6, now(), $7)`
    const unread = randomUUID()
    await client.query(put, [unread, userId, wsId, pageId, eventId, 'ne1:a', null])
    const row = (await client.query(`SELECT channel, state, target_email_id, scheduled_at - now() AS wait FROM notification_delivery WHERE notification_id = $1`, [unread])).rows
    if (row.length === 1 && row[0].channel === 'email' && row[0].state === 'pending' && row[0].target_email_id === emailId) ok('★ 안 읽은 알림 → 대표 주소로 pending 배달 하나가 예약된다(트리거)')
    else fail(`★ 알림 하나에 pending 배달 하나가 예약되어야 한다: ${JSON.stringify(row)}`)
    const mins = (await client.query(`SELECT extract(epoch FROM scheduled_at - now()) / 60 AS m FROM notification_delivery WHERE notification_id = $1`, [unread])).rows[0]?.m
    if (mins > 4 && mins <= 5) ok('★ 예약 시각은 지금 + 5분')
    else fail(`예약 시각이 지금 + 5분이 아니다: ${mins}분`)
    const already = randomUUID()
    await client.query(put, [already, userId, wsId, pageId, eventId, 'ne1:b', new Date()])
    const none = (await client.query(`SELECT count(*)::int AS n FROM notification_delivery WHERE notification_id = $1`, [already])).rows[0].n
    if (none === 0) ok('★ 만들 때 이미 읽음인 알림은 예약하지 않는다')
    else fail('이미 읽음인 알림에 배달이 예약되었다')
    await client.query(`INSERT INTO user_notification_pref (user_id, email) VALUES ($1, false)`, [userId])
    const off = randomUUID()
    await client.query(put, [off, userId, wsId, pageId, eventId, 'ne1:c', null])
    const offN = (await client.query(`SELECT count(*)::int AS n FROM notification_delivery WHERE notification_id = $1`, [off])).rows[0].n
    if (offN === 0) ok('★ pref.email = false 면 예약하지 않는다')
    else fail('메일을 끈 사람의 알림에 배달이 예약되었다')
    await client.query(`DELETE FROM user_notification_pref WHERE user_id = $1`, [userId])

    const deliveryId = (await client.query(`SELECT id FROM notification_delivery WHERE notification_id = $1`, [unread])).rows[0].id
    const mustReject23514 = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        fail(`★ ${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        if (e.code === '23514' && e.constraint === constraint) ok(`★ ${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    const upd = (set) => `UPDATE notification_delivery SET ${set} WHERE id = $1`
    await mustReject23514('모르는 막은 까닭', upd(`state = 'suppressed', suppress_reason = 'because'`), [deliveryId], 'ck_notification_delivery_reason')
    await mustReject23514('막았는데 까닭이 없다', upd(`state = 'suppressed'`), [deliveryId], 'ck_notification_delivery_suppressed')
    await mustReject23514('까닭이 있는데 막지 않았다', upd(`suppress_reason = 'user_active'`), [deliveryId], 'ck_notification_delivery_suppressed')
    await mustReject23514('보냈는데 시각이 없다', upd(`state = 'sent'`), [deliveryId], 'ck_notification_delivery_sent')
    await mustReject23514('모르는 상태', upd(`state = 'lost'`), [deliveryId], 'ck_notification_delivery_state')
    await mustReject23514('모르는 채널', upd(`channel = 'pigeon'`), [deliveryId], 'ck_notification_delivery_channel')
    await mustReject23514('이메일 배달에 수신 주소가 없다(A4)', upd(`target_email_id = NULL`), [deliveryId], 'ck_notification_delivery_email_target')
    await mustReject23514('시도 횟수 4', upd(`attempts = 4`), [deliveryId], 'ck_notification_delivery_attempts')
    for (const reason of ['user_active', 'read_before_send', 'channel_disabled', 'not_member', 'no_address']) {
      await client.query('SAVEPOINT probe')
      await client.query(upd(`state = 'suppressed', suppress_reason = '${reason}'`), [deliveryId])
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    ok('막은 까닭 5종(user_active · read_before_send · channel_disabled · not_member · no_address)이 통과한다')
    await mustReject(
      '같은 알림 · 같은 채널의 배달 둘',
      `INSERT INTO notification_delivery (id, notification_id, channel, target_email_id, state, scheduled_at) VALUES ($1, $2, 'email', $3, 'pending', now())`,
      [randomUUID(), unread, emailId],
    )
    await client.query(`INSERT INTO scheduled_job (id, kind, run_at, dedupe_key) VALUES ($1, 'notification_email_send', now(), $2)`, [randomUUID(), `probe-${randomUUID()}`])
    ok('일의 종류 notification_email_send 가 통과한다(0182)')
  }
}
