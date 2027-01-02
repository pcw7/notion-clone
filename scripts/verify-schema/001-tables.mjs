// 마이그레이션을 추가하면 여기도 함께 갱신한다. 빠뜨리면 그 테이블은
// 누가 지워도 검증이 통과한다 — 0004 의 level_capability 가 실제로 그랬다.
const EXPECTED_TABLES = [
  'auth_event', 'block', 'credential', 'doc_snapshot', 'doc_update',
  'group', 'group_member', 'level_capability',
  'mfa_backup_code', 'mfa_method', 'organization', 'otp_challenge',
  'page_version', 'region',
  'acl_entry', 'block_acl_meta', 'favorite', 'file', 'recent_visit', 'search_document',
  // W8-a DB 코어 (0013)
  'database', 'data_source', 'database_data_source', 'property', 'select_option',
  'page', 'page_property_value', 'relation_edge',
  // W8-b 뷰 (0015)
  'view', 'view_property', 'filter_operator',
  // 코멘트 1조각 (0018)
  'discussion', 'comment', 'reaction',
  // 코멘트 3조각 — 활동 · 구독 · 알림 (0020)
  'activity_event', 'subscription', 'notification',
  // 코멘트 5a조각 — 멘션의 역인덱스 (0021)
  'link_edge',
  // 보드 4a조각 — 뷰별 · 그룹별 수동 순서 (0022)
  'row_position',
  // 보드 4c-1조각 — status 의 세 범주 (0023)
  'status_group',
  // Teamspace · 게스트 · 그룹 7c-1조각 (0028)
  'teamspace', 'teamspace_member',
  // 접근 요청 7e-1조각 (0033)
  'access_request',
  // 잠금 7f-1조각 (0034)
  'node_lock',
  // 정책 7g-2조각 (0036)
  'security_policy',
  // 행의 레이아웃 8f-2조각 (0044)
  'page_layout', 'layout_tab', 'layout_module',
  // 설정 값 표 8h조각 (0045)
  'setting_value',
  // 요금제 · 엔타이틀먼트 · 결제 구독 8k-1조각 (0047)
  'plan', 'plan_entitlement', 'billing_subscription',
  // 개인 필터 · 정렬 2h-1조각 (0059)
  'view_user_override',
  // 수식 속성의 의존 그래프 2i-2조각 (0060)
  'property_dependency',
  // 수식 값의 캐시 2j-2조각 (0062)
  'derived_value',
  // 레이아웃의 직전 버전 3e-1조각 (0066)
  'page_layout_history',
  // 공용 스케줄러 4a-1조각 (0068)
  'scheduled_job',
  // 리마인더 4c-1조각 (0072)
  'reminder',
  // 사이트 주소 6c-1조각 (0093)
  'site_domain',
  // 폼 7a-1조각 (0094) · 7a-2a조각 (0095)
  'form_view', 'form_question', 'form_submission_meta',
  // 커스텀 이모지 7c-1조각 (0096)
  'custom_emoji',
  // 제안 메타 SG-2조각 (0140)
  'suggestion',
  // 공개 API 의 개인 토큰 API-1 (0145)
  'api_token',
  // 공개 API 의 파일 올리기 세션 API-7 (0150)
  'api_file_upload',
  // 공개 API 의 웹훅 구독 · 아웃박스 API-8 (0151)
  'api_webhook_subscription', 'api_webhook_event',
  // MCP 서버의 도구 호출 기록 MC-1 (0177)
  'mcp_tool_call',
  // 표의 변경 기록 RT-1 (0153)
  'data_source_change', 'data_source_change_floor',
  // 개인 뷰 상태 · 지운 속성의 조건을 뺀 알림 RT-3 (0154)
  'view_personal_change', 'view_filter_notice', 'view_filter_notice_seen',
  // 속성 타입 바꾸기의 되돌리기 UC-1 (0232)
  'property_conversion', 'property_conversion_cell',
  // AI 1차 기반 AI-1 (0146)
  'workspace_ai_setting', 'ai_usage', 'ai_grant', 'ai_daily_usage',
  // AI 채팅 · 내 AI 지시 AI-6 (0148)
  'ai_chat_session', 'ai_chat_message', 'ai_user_setting',
  // AI 로 데이터베이스 만들기의 제안 · 적용 기록 BA-1 (0185)
  'ai_build_run',
  // 관리 역할 AR-1 (0192)
  'admin_role',
  // AI 채팅에 붙인 파일 FI-1 (0171)
  'ai_chat_attachment',
  // 조회 분석 VA-1 (0161)
  'page_view', 'page_view_opt_out',
  // 편집 수 VA-3 (0162)
  'page_edit',
  // 검색 기록 VA-5 (0163)
  'search_query',
  // 게시한 페이지의 암호 — 여는 시도의 실패 UL-1 (0235)
  'public_unlock_failure',
  'schema_migration', 'scim_token', 'session_policy', 'sso_config',
  'user', 'user_email', 'user_session',
  'workspace', 'workspace_invite', 'workspace_member',
]

/** 파티션은 부모 테이블 하나로 센다. doc_update_p00..p15 · activity_event_YYYY 를 매번 나열하지 않는다. */
const PARTITION_RE = /^(doc_update_p\d+|activity_event_(\d{4}|default))$/

export default async function run({ client, ok, fail }) {
  console.log('\n[1] 테이블')
  {
    const { rows } = await client.query(`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
    `)
    const got = new Set(rows.map((r) => r.tablename))
    const missing = EXPECTED_TABLES.filter((t) => !got.has(t))
    const extra = [...got].filter((t) => !EXPECTED_TABLES.includes(t) && !PARTITION_RE.test(t))
    if (missing.length) fail(`누락: ${missing.join(', ')}`)
    else ok(`${EXPECTED_TABLES.length}개 전부 존재`)
    if (extra.length) console.log(`  · 목록 밖: ${extra.join(', ')}`)

    // 파티션 수가 줄면 그 해시 구간의 본문이 저장되지 않는다 — 조용히 실패한다.
    const parts = [...got].filter((t) => /^doc_update_p\d+$/.test(t))
    if (parts.length === 16) ok('doc_update 해시 파티션 16개')
    else fail(`doc_update 파티션이 ${parts.length}개다 (16개여야 함)`)
  }
}
