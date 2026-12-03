-- 반복 템플릿의 끝 처리 — 멈춤 알림 · 잇단 실패의 물러남 (65번 트랙 RP-3 · F-08-04)
--
-- 정본: docs/research/00-canonical-data-model.md §3.5 [보강 RP-0] ⑧ · ⑪ (멈춤 알림 · 물러남 · 상한 잠금) · §3.8 `notification.kind` · `activity_event.type`
--
-- ① template_repeat.failure_count — 회차를 만들다 예기치 않게 던진 횟수(잇단). 성공 · 건너뜀 · 다시 정하기(PUT)에서 0으로 돌아간다.
--    다섯 번째에 `failing` 으로 멈춘다(앱이 센다 · DB 는 음수만 막는다).
-- ② paused_reason 에 'failing' — 여러 번 연달아 실패했다. 다시 정하면 풀린다(다른 까닭과 같다).
-- ③ notification.kind 에 'template_repeat_paused' · activity_event.type 에 'template_repeat.paused' — 멈춤을 정한 사람(떠났으면 표의 구조를 고칠 수
--    있는 사람)의 인박스에 한 번. 알림의 page_id 는 표(데이터베이스)다 — 표를 볼 수 있는 사람만 인박스에서 본다. 이벤트의 payload 는 템플릿 id · 까닭 코드만.
--
-- 기존 행: CHECK 은 넓히기만 한다 · 새 열은 기본값 0 — 그대로 지난다.

ALTER TABLE template_repeat
  ADD COLUMN failure_count int NOT NULL DEFAULT 0
    CONSTRAINT ck_template_repeat_failure_count CHECK (failure_count >= 0);

ALTER TABLE template_repeat DROP CONSTRAINT ck_template_repeat_paused_reason;
ALTER TABLE template_repeat ADD CONSTRAINT ck_template_repeat_paused_reason
  CHECK (paused_reason IN ('creator_left', 'no_permission', 'template_broken', 'failing'));

ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN (
  'mention', 'comment', 'comment_reply', 'page_update',
  'invite', 'reminder', 'person_property_assigned', 'suggestion',
  'access_requested', 'access_granted',
  'automation',
  'verification_expired',
  'template_repeat_paused'));

ALTER TABLE activity_event DROP CONSTRAINT activity_event_type_check;
ALTER TABLE activity_event ADD CONSTRAINT activity_event_type_check CHECK (type IN (
  'block.updated', 'property.updated', 'comment.created', 'user.mentioned',
  'page.created', 'page.moved', 'page.trashed',
  'suggestion.created', 'suggestion.accepted',
  'access.requested', 'access.granted',
  'reminder.fired',
  'person.assigned',
  'automation.notified',
  'verification.expired',
  'template_repeat.paused'));

COMMENT ON COLUMN template_repeat.failure_count IS 'RP-3: 잇단 실패 수 — 성공 · 건너뜀 · 다시 정하기에서 0. 다섯째 실패에 failing 으로 멈춘다. 실패는 회차 트랜잭션 밖의 짧은 트랜잭션이 센다(롤백돼도 남는다).';
COMMENT ON COLUMN template_repeat.paused_reason IS
  'RP-1 · RP-3: 멈춘 까닭 — creator_left(정한 사람이 떠났다) · no_permission(그 표에 행을 만들 수 없다) · template_broken(템플릿을 복제할 수 없다) · failing(여러 번 연달아 실패했다). 다시 정하면 풀린다.';
