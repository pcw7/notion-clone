-- FX-23 — 블록 · 페이지를 가리키는 외래 키의 색인 (정본 00-canonical-data-model.md §3.4 [보강 FX-23])
--
-- Postgres 는 외래 키의 **가리키는 쪽** 칸에 색인을 만들어 주지 않는다. 블록 한 행을 지울 때마다 ON DELETE 가 그 블록을 가리키는 표를 하나씩 뒤지는데,
-- 색인이 없는 표는 처음부터 끝까지 읽는다 — 개발 DB(구독 61만 · AI 사용 27만 · 알림 19만 행)에서 **블록 하나에 60ms 안팎**이었다. 본문의 블록은 휴지통을
-- 거치지 않고 바로 지워지므로(§3.4) 긴 글에서 여러 줄을 지우는 저장이 지운 줄 수만큼 그 값을 문다.
--
-- 빌 수 있는 칸은 찬 행만 담는다(`= $1` 은 NULL 이 아님을 뜻하므로 외래 키의 질의가 부분 색인을 쓴다). 빠진 것이 다시 생기면 `db:verify:schema` 가 잡는다.
-- 색인을 만드는 동안 그 표의 쓰기가 멈춘다(개발 DB 에서 모두 합쳐 몇 초). `CONCURRENTLY` 로 하지 않는 까닭은 0155 와 같다.

-- ── 블록을 가리키는 것 ──────────────────────────────────────────────

CREATE INDEX ix_subscription_page ON subscription (page_id);
CREATE INDEX ix_notification_page ON notification (page_id);
CREATE INDEX ix_ai_usage_page ON ai_usage (page_id) WHERE page_id IS NOT NULL;
CREATE INDEX ix_automation_run_trigger_page ON automation_run (trigger_page_id) WHERE trigger_page_id IS NOT NULL;
CREATE INDEX ix_automation_event_page ON automation_event (page_id);
CREATE INDEX ix_recent_visit_block ON recent_visit (block_id);
CREATE INDEX ix_favorite_block ON favorite (block_id);
CREATE INDEX ix_workspace_invite_page ON workspace_invite (page_id) WHERE page_id IS NOT NULL;
CREATE INDEX ix_ai_build_run_database ON ai_build_run (database_id) WHERE database_id IS NOT NULL;
CREATE INDEX ix_template_repeat_last_page ON template_repeat (last_page_id) WHERE last_page_id IS NOT NULL;
CREATE INDEX ix_ai_user_setting_instructions ON ai_user_setting (instructions_page_id) WHERE instructions_page_id IS NOT NULL;
CREATE INDEX ix_page_view_opt_out_page ON page_view_opt_out (page_id);

-- ── 페이지 행(`page` — 데이터베이스의 행 · 템플릿)을 가리키는 것 ─────

CREATE INDEX ix_row_position_row ON row_position (row_id);
CREATE INDEX ix_view_default_template ON view (default_template_page_id) WHERE default_template_page_id IS NOT NULL;
