-- 속성 타입 바꾸기의 되돌리기 — 바꾸기 앞의 칸을 기한까지 남긴다 (UC-1 · F-03-14)
--
-- 정본: docs/research/00-canonical-data-model.md §3.5 [보강 UC-1]
--
-- 타입을 바꾸면 그 속성의 칸을 모두 다시 쓴다(0053). 새 타입으로 못 읽는 값은 사라지고, 글을 거치므로 남은 값도 꾸밈(굵게 · 링크) · 시각 따위를
-- 잃는다. 여기에 바꾸기마다 한 벌을 남긴다.
--   ① property_conversion — 바꾸기 하나. 속성마다 쌓이고(`seq` — 큰 것이 마지막) 원래 타입으로 다시 바꾸면 맨 위가 풀린다(행을 지운다).
--      옛 `config` · 상태의 범주(옵션 id → 범주) · 날짜의 뷰별 형식도 함께 — 칸만으로는 되돌릴 수 없다.
--   ② property_conversion_cell — 행마다 바꾸기 앞의 칸(`before`)과 바꾼 결과(`after` · 비었으면 NULL). `after` 는 "그 뒤에 사람이 고쳤는가"를
--      가리는 데 쓴다 — 고친 칸은 옛 값으로 덮지 않는다.
-- 기한(`expires_at`)이 지나면 보존 잡(`data_retention`)이 지운다. 행 · 속성이 완전히 지워지면 함께 사라진다.

CREATE TABLE property_conversion (
  id           uuid PRIMARY KEY,
  property_id  text NOT NULL REFERENCES property(id) ON DELETE CASCADE,
  seq          integer NOT NULL,
  from_type    property_type NOT NULL,
  to_type      property_type NOT NULL,
  from_config  jsonb NOT NULL,
  -- 상태에서 나갈 때만 — { "<옵션 id>": "todo" | "in_progress" | "complete" }
  from_groups  jsonb NULL,
  -- 날짜에서 나갈 때만 — [{ "view_id", "date_format", "time_format" }]
  view_formats jsonb NULL,
  -- 바꾸며 빈 칸이 된 수(되돌리기 화면이 말한다)
  lost         integer NOT NULL,
  converted_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,

  CONSTRAINT ux_property_conversion_seq UNIQUE (property_id, seq),
  CONSTRAINT ck_property_conversion_seq CHECK (seq >= 1),
  CONSTRAINT ck_property_conversion_types CHECK (from_type <> to_type),
  CONSTRAINT ck_property_conversion_lost CHECK (lost >= 0),
  CONSTRAINT ck_property_conversion_expiry CHECK (expires_at > converted_at),
  -- 범주 없이 상태로 되돌리면 모든 옵션이 할 일이 된다 — 빠뜨리지 못하게
  CONSTRAINT ck_property_conversion_groups CHECK ((from_type = 'status') = (from_groups IS NOT NULL)),
  CONSTRAINT ck_property_conversion_formats CHECK (view_formats IS NULL OR from_type = 'date')
);

CREATE INDEX ix_property_conversion_expires ON property_conversion (expires_at);

CREATE TABLE property_conversion_cell (
  conversion_id uuid NOT NULL REFERENCES property_conversion(id) ON DELETE CASCADE,
  page_id       uuid NOT NULL REFERENCES page(id) ON DELETE CASCADE,
  before        jsonb NOT NULL,
  after         jsonb NULL,
  CONSTRAINT pk_property_conversion_cell PRIMARY KEY (conversion_id, page_id)
);

-- 행을 완전히 지울 때의 CASCADE 가 이 표를 통째로 훑지 않게
CREATE INDEX ix_property_conversion_cell_page ON property_conversion_cell (page_id);

COMMENT ON TABLE property_conversion IS
  'F-03-14 · UC-1. 속성 타입 바꾸기 하나의 되돌리기 정보. 원래 타입으로 다시 바꾸면 맨 위(seq 최대)가 풀리며 지워진다.';
