-- 알림 메일 채널 — 배달 표 · 설정 표 · 5분 뒤 예약 트리거 · 워커 잡 (71번 트랙 NE-1 · F-11-11)
--
-- 정본: docs/research/00-canonical-data-model.md DDL 의 notification_delivery · user_notification_pref · §3.8 배달 파이프라인(3단 필터) ·
--       §3.8 [보강 NE-1] · 불변식 A4 · §3.10 [보강] 공용 스케줄러(열다섯 번째 소비자)
--
-- ① notification_delivery — 정본 DDL 그대로 + 두 칸(attempts · last_error)과 CHECK. 지금 쓰는 채널은 'email' 뿐이다(나머지는 DDL 대로 열어 둔다).
--    · suppress_reason 을 CHECK 로 승격한다(정본 주석의 3종 + 'not_member' · 'no_address')
--    · 불변식: (state='suppressed') ⟺ suppress_reason 이 있다 · 보냈으면(sent) 시각이 있다 · 보냈거나 막았으면 횟수 ≥ 0 · attempts 는 0 ~ 3
--    · A4: channel='email' 이면 target_email_id 가 있다(그 사람의 is_primary 주소). 주소를 지우면 그 주소로 갈 배달도 함께 지워진다(CASCADE —
--      지운 주소로는 보내지 않는다)
--    · 알림 하나에 같은 채널의 배달은 하나(UNIQUE)
-- ② user_notification_pref — 정본 DDL 그대로. 행이 없으면 기본값(email 켬 · always_send_email 끔)이다. 이 조각은 email · always_send_email 만 읽는다.
-- ③ AFTER INSERT 트리거 on notification — 알림 행이 생기면 email 배달을 now() + 5분으로 예약한다. 알림을 만드는 곳이 여덟 곳이라(fanout 4 ·
--    reminder · 검증 만료 · 반복 템플릿 · 자동화) 앱의 함수 하나로 모으는 것보다 행 자체에 거는 것이 빠뜨릴 수 없다.
--    · 만들 때 이미 읽음이면(presence 로 읽음 처리된 것) 예약하지 않는다
--    · pref.email = false 면 예약하지 않는다(행이 없으면 켜짐)
--    · 대표 주소가 없으면 예약하지 않는다(보낼 곳이 없다 — 보내기 직전의 no_address 는 예약 뒤에 사라진 경우)
-- ④ scheduled_job.kind 에 'notification_email_send'.

-- ② 설정
CREATE TABLE user_notification_pref (
  user_id           uuid PRIMARY KEY REFERENCES "user"(id),
  desktop_push      boolean NOT NULL DEFAULT true,
  mobile_push       boolean NOT NULL DEFAULT true,
  email             boolean NOT NULL DEFAULT true,
  slack             boolean NOT NULL DEFAULT false,
  always_send_email boolean NOT NULL DEFAULT false
);

COMMENT ON TABLE user_notification_pref IS
  '정본 DDL. 인박스는 채널이 아니라 끌 수 없다(칸을 두지 않는다). NE-1 은 email · always_send_email 만 읽는다. 행이 없으면 기본값.';

-- ① 배달
CREATE TABLE notification_delivery (
  id               uuid PRIMARY KEY,
  notification_id  uuid NOT NULL REFERENCES notification(id) ON DELETE CASCADE,
  channel          text NOT NULL,
  target_email_id  uuid NULL REFERENCES user_email(id) ON DELETE CASCADE,
  state            text NOT NULL,
  scheduled_at     timestamptz NOT NULL,
  sent_at          timestamptz NULL,
  suppress_reason  text NULL,
  attempts         integer NOT NULL DEFAULT 0,
  last_error       text NULL,
  CONSTRAINT ck_notification_delivery_channel CHECK (channel IN ('in_app', 'desktop_push', 'mobile_push', 'email', 'slack')),
  CONSTRAINT ck_notification_delivery_state CHECK (state IN ('pending', 'suppressed', 'sent', 'failed')),
  CONSTRAINT ck_notification_delivery_reason CHECK (
    suppress_reason IS NULL OR suppress_reason IN ('user_active', 'read_before_send', 'channel_disabled', 'not_member', 'no_address')
  ),
  CONSTRAINT ck_notification_delivery_suppressed CHECK ((state = 'suppressed') = (suppress_reason IS NOT NULL)),
  CONSTRAINT ck_notification_delivery_sent CHECK ((state = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT ck_notification_delivery_email_target CHECK (channel <> 'email' OR target_email_id IS NOT NULL),
  CONSTRAINT ck_notification_delivery_attempts CHECK (attempts BETWEEN 0 AND 3)
);

CREATE INDEX ix_notification_delivery_due ON notification_delivery (state, scheduled_at);
CREATE UNIQUE INDEX ux_notification_delivery_channel ON notification_delivery (notification_id, channel);

COMMENT ON TABLE notification_delivery IS
  '정본 DDL + attempts · last_error. 불변식 A4: channel=email 이면 target_email_id(대표 주소). NE-1: 알림 메일에는 내용을 싣지 않는다(건수만) — 정본 [보강 NE-1].
   failed 는 attempts < 3 이면 scheduled_at(백오프) 이후 다시 집힌다 · 3 이면 끝.';

-- ③ 예약
CREATE FUNCTION schedule_notification_email() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  primary_id uuid;
BEGIN
  IF NEW.read_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM user_notification_pref p WHERE p.user_id = NEW.recipient_id AND p.email = false) THEN
    RETURN NEW;
  END IF;
  SELECT e.id INTO primary_id
    FROM user_email e
   WHERE e.user_id = NEW.recipient_id AND e.is_primary AND e.verified_at IS NOT NULL;
  IF primary_id IS NULL THEN
    RETURN NEW;
  END IF;
  INSERT INTO notification_delivery (id, notification_id, channel, target_email_id, state, scheduled_at)
  VALUES (gen_random_uuid(), NEW.id, 'email', primary_id, 'pending', now() + interval '5 minutes');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_notification_schedule_email
  AFTER INSERT ON notification
  FOR EACH ROW EXECUTE FUNCTION schedule_notification_email();

-- ④ 일의 종류
ALTER TABLE scheduled_job DROP CONSTRAINT ck_scheduled_job_kind;
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_kind
  CHECK (kind IN ('version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch',
                  'automation_webhook', 'verification_expire', 'api_webhook_deliver', 'ai_autofill_dispatch', 'ai_autofill_schedule',
                  'ai_chat_file_gc', 'template_repeat_dispatch', 'notification_email_send'));
