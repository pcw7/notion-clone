# 번들 줄이기 (BD-1) — 처음 받는 JS 의 구성과 지연으로 옮긴 것

예산(`src/lib/perf/bundle-budget.ts`)은 **그대로 두었다** — 되찾은 여유는 다음 기능의 몫이다. 크기는 모두 gzip KB, `npm run check:bundle` 의 잣대(경로마다 `rootMainFiles` ∪ 그 경로의 `entryJSFiles`, 파일마다 gzip 한 합)다.

## 재는 법 (다음 조각이 그대로 다시 쓴다)

```bash
npm run build
npx next experimental-analyze --output          # Next 16 이 싣고 오는 Turbopack 분석기 → .next/diagnostics/analyze (빌드 뒤에 — 빌드가 .next 를 비운다)
node scripts/bundle-breakdown.mjs '^/w/\[workspaceId\]/\[pageId\]/page$' --by=file --top=40   # 모듈별 KB
node scripts/bundle-breakdown.mjs '<경로>' --by=pkg                                            # 패키지 · 폴더별
node scripts/bundle-breakdown.mjs '<경로>' --cut="search-overlay.tsx;settings/mfa-panel"       # 그것을 지연시키면 몇 KB 가 빠지나
node scripts/bundle-breakdown.mjs '<경로>' --why=table-api.ts                                  # 왜 들어왔나(진입점까지의 사슬)
```

분석기 실행은 빌드와 청크 해시가 달라(서버 액션 id 등 — 파일마다 수십 바이트) 이름이 아니라 **크기가 가장 가까운 분석 청크**와 잇는다. 모듈별 KB 는 파일의 실제 gzip 을 분석 청크 안 원본 모듈의 `compressed_size` 비율로 나눈 **어림값**(±0.1)이고, 합은 실제와 같다. `--cut` 은 모듈 그래프(동기 의존)에서 후보를 끊고 진입점에서 다시 닿는 것만 남겨 뺀 값이라, 청크 경계에 덧붙는 몫(지연 청크 하나에 약 0.1~0.3KB)은 세지 않는다.

## 전 → 후

| 경로 | 전 | 후 | 차 | 예산 |
|---|---:|---:|---:|---:|
| `/w/[workspaceId]/[pageId]` | 448.3 | 427.4 | **−20.9** | 450 |
| `/w/[workspaceId]/settings` | 228.8 | 176.4 | **−52.4** | 230 |
| `/w/[workspaceId]/db/[databaseId]/templates/[templateId]` | 464.7 | 453.6 | **−11.1** | 470 |
| `/w/[workspaceId]/db/[databaseId]` | 469.3 | 457.1 | −12.2 | 520 |
| `/w/[workspaceId]/ai` | 192.3 | 181.3 | −11.0 | 211 |
| `/w/[workspaceId]` · inbox · library · teamspaces(·[id]) | 184.1~189.9 | 173.1~178.9 | −11.0 | 230 |
| 편집기 없는 화면(로그인 · 공개 · 초대 · 오프라인 …) | 131.3~137.0 | 131.5~137.3 | +0.2~0.3 | 160 |

편집기 없는 화면의 +0.2~0.3 은 모든 경로가 받는 공통 청크의 구성이 바뀐 몫이다(새 코드가 든 것이 아니다 — 모듈 단위로는 잡음 수준).

## 지연으로 옮긴 것

| 무엇 | 어디서 빠졌나(KB) | 처음 화면에 필요? | 어떻게 |
|---|---|---|---|
| 설정 패널(2단계 인증 QR `uqr` · 오프라인 · 이모지 올리기(버퍼 폴리필 6.1) · 감사 · API 토큰 · 사람 …) | 설정 ≈ −39 | 지금 패널 하나만 | `settings/panels-lazy.tsx` — 서버 렌더 그대로 · 지금 패널의 청크는 `<link rel=preload>` · 열지 않은 패널은 받지 않는다 |
| 검색 오버레이의 사람 고르개(표 API 4.3 · 자동화 말 1.6 · 고르개 1.2 …) + `LEFT_USER` 한 글자 때문에 오던 셀 형식 · 속성 계약(4.2) | 편집기 없는 `/w` −11.0 | 아니다(칩을 누른 뒤) | `search-overlay.tsx` 의 `dynamic` · 칩에 올리거나 포커스하면 미리 받기 · `lib/database/left-user.ts` |
| 행 페이지 전용 머리(행 제목 · 속성 묶음 · 확인 배지) | 페이지 — 위와 합쳐 −9.2(표 API 는 둘 다 끊겨야 빠진다) | 행 페이지에서만 | `[pageId]/row-page-lazy.tsx` — 행 페이지는 서버 렌더 + 미리 받기, 보통 페이지는 받지 않는다 |
| 코드 강조 핵심(highlight.js core · lowlight) | 편집기 경로 −6.1 | 아니다(문법이 원래 비동기) | `code-grammars.ts` — 첫 문법과 나란히 받는다(칠해지는 때가 같다) |
| 공유 패널의 웹 게시 · 페이지 접근 절 | 페이지 · db −4.4 | 아니다(연 뒤 목록이 온 뒤) | `share-panel.tsx` 의 `dynamic` · 패널을 여는 순간 미리 받기 |
| 코멘트 패널(본문 편집기가 `openCommentThread` 하나 때문에 끌고 왔다) | 템플릿 −4.3 | 템플릿엔 패널이 없다 | `[pageId]/comment-events.ts` 로 이벤트만 떼었다 |

## 남은 구성 — 페이지 화면(427.4)

| 모듈 | KB | 처음 화면에 필요? | 다음 조치 후보 |
|---|---:|---|---|
| next(react-dom 57.7 · 라우터 · RSC 클라이언트) | 137.3 | 예 | 없음 |
| ProseMirror(view 28.1 · model 12.5 · transform 8.4 · tables 7.6 · state 3.6 · commands 3.0 …) | ≈ 66 | 예(편집기) | 표 플러그인(7.6)은 표가 없는 문서엔 필요 없다 — 문서에 표가 생길 때 붙이는 구조가 되면 |
| Yjs · lib0 · y-prosemirror · Hocuspocus | ≈ 36 | 예(협업) | 없음 |
| `src/lib/editor` | 63.1 | 대부분 예 | 제안 모드(suggestion-original 2.8 · suggestion-mode 2.4)는 제안이 있을 때만 — 쪼개려면 플러그인 구성을 바꿔야 한다 |
| 버퍼 폴리필(lib0 의 `Buffer` 참조) | 6.1 | 아니다(브라우저 경로는 안 쓴다) | lib0 를 고치지 않는 한 빠지지 않는다 |
| `[pageId]` 화면 부품(본문 편집기 12.1 · 커버 3.2 · 공유 2.0 · 코멘트 1.8 · 거터 2.1 …) | 45.2 | 일부 | 페이지 메뉴의 패널(기록 · 업데이트 · 옮기기 · 내보내기 ≈ 7)과 코멘트 패널의 몸(≈ 4) — 단추와 패널의 상태를 나눠야 한다 |
| 워크스페이스 레이아웃(사이드바 4.3 · 검색 오버레이 3.9 …) | 25.3 | 대부분 예 | 사이드바의 팝업(휴지통 · 가져오기 · 워크스페이스 전환 · 팀스페이스 만들기 ≈ 7 — 모든 `/w` 경로) |

## 설정(176.4) · 템플릿(453.6)

- 설정: next 131.2 · 레이아웃(사이드바 · 검색 오버레이 …) 22.3 · 오프라인 동기 3.5 · 설정 화면 3.3. 남은 큰 것은 레이아웃 공통이다(위의 사이드바 팝업).
- 템플릿: 페이지 화면의 편집기 묶음 + 표(`database-table` 9.2 · 셀 · 열 메뉴 · 수식 함수 2.7) — 템플릿의 속성 표는 처음 화면이다.

## 주의 — 예산이 세지 않는 몫

서버가 그리는 지연 부품(지금 설정 패널 · 행 페이지의 머리)은 그 청크를 `<link rel=preload>` 로 처음에 함께 받는다. 예산은 세지 않지만 그 화면의 실제 내려받기에는 든다 — 이번에 줄인 것은 **그 화면이 그리지 않는 것**(열지 않은 패널 · 보통 페이지의 행 부품)이라 실제로도 받지 않는다. 클릭으로 처음 그려지는 지연 부품은 자기 Suspense 경계가 없다(`loading` 을 주지 않는다) — 청크가 올 때까지 앞 화면을 그대로 두고 한 번에 나타난다(BX-2 와 같다). 그래서 첫 열림이 청크 받는 만큼 늦을 수 있어 열기 전에 미리 받는다(칩 · 패널).

서버가 그린 지연 부품은 HTML 이 먼저 보이고 하이드레이트는 그 청크가 들어온 뒤다 — e2e 가 HTML 만 보고 곧바로 만지면 React 가 듣지 못한다(전체 판에서 감사 로그 절이 거르기 없는 CSV 를 읽었다 → `waitHydrated` 를 기다리게 고쳤다). 지연으로 옮긴 패널을 만지는 절은 하이드레이트를 기다린다.

---

# 번들 줄이기 2 (BD-2) — 템플릿 · 페이지 경로

BD-1 뒤 기능이 쌓여 템플릿이 예산 1.5KB 앞까지 왔다. 목표 — 템플릿 ≤ 458 · `[pageId]` ≤ 432(예산까지 약 10KB 씩). 예산은 그대로다. 재는 법은 위와 같다(`npm run build` → `npx next experimental-analyze --output` → `scripts/bundle-breakdown.mjs`).

## 전 → 후

| 경로 | 전 | 후 | 차 | 예산 |
|---|---:|---:|---:|---:|
| `/w/[workspaceId]/db/[databaseId]/templates/[templateId]` | 468.5 | 457.0 | **−11.5** | 470 |
| `/w/[workspaceId]/[pageId]` | 440.3 | 430.8 | **−9.5** | 450 |
| `/w/[workspaceId]/db/[databaseId]` | 474.3 | 322.8 | **−151.5** | 520 |
| `/w/[workspaceId]/ai` | 182.7 | 178.3 | −4.4 | 211 |
| `/w/[workspaceId]` · inbox · library · settings · teamspaces(·[id]) | 174.5~180.3 | 170.1~176.2 | −4.1~−4.4 | 230 |
| 편집기 없는 화면(로그인 · 공개 · 초대 · 오프라인 …) | 131.5~137.3 | 그대로 | 0 | 160 |

## 지연으로 옮긴 것 · 떼어 낸 것

KB 는 옮기기 전 빌드에서 `--cut` 으로 잰 어림(모듈 그래프에서 끊었을 때 빠지는 몫)이다. 남는 단추 · 래퍼 몫을 뺐다.

| 무엇 | 템플릿 | 페이지 | 처음 화면에 필요? | 어떻게 |
|---|---:|---:|---|---|
| 커버 상태 통로 — 아이콘 칸이 `useHasPageCover` 하나 때문에 커버 모듈(배너 · 고르개 · 올리기) 전체를 끌고 왔다 | −4.2 | 0 | 템플릿 · db 머리엔 커버가 없다 | `[pageId]/page-cover-context.ts` 로 떼었다(청크가 늘지 않는다) |
| 블록 메뉴(핸들 · 우클릭 · Mod+/) | −1.8 | −1.8 | 아니다(연 뒤) | `body-popups-lazy.tsx` 의 `BlockMenuLazy` · 편집기가 준비되면 곧바로 미리 받는다(`prefetchEditorPopups`) |
| 서식 툴바(글을 고른 뒤) | −1.2 | −1.2 | 아니다 | 같다(`FormatToolbarLazy`) |
| 페이지 안 찾기 막대(Ctrl/Cmd+F) | −0.7 | −0.7 | 아니다 | 같다(`FindBarLazy`) |
| 워크스페이스 스위처의 메뉴(목록 · 계정 바꾸기 · 로그아웃 가드) | ≈ −2.1 | ≈ −2.1 | 아니다(이름을 누른 뒤) | `workspace-switcher-menu.tsx` — 단추 · 여닫기는 그대로 · 올리거나 포커스하면 미리 받기 |
| 가져오기 창 | ≈ −1.8 | ≈ −1.8 | 아니다 | 창은 `import-dialog.tsx` · 단추는 `import-button.tsx` · 올리거나 포커스하면 미리 받기 |
| teamspace 만들기 폼 | −1.3 | −1.3 | 아니다("+" 뒤) | `sidebar.tsx` 의 `dynamic` · 올리거나 포커스하면 미리 받기 |
| 페이지 기록 창(목록 · 읽기 전용 미리보기 · 되돌리기) | 0 | ≈ −2.2 | 아니다 | 단추는 `page-history-button.tsx` · 메뉴("···")가 열리거나 올리면 미리 받기 |
| 페이지 웹훅 칸(업데이트 패널 안) | 0 | −1.4 | 아니다 | `page-updates.tsx` 의 `dynamic` · 메뉴가 열리면 미리 받기 |
| 코멘트 반응 줄 | 0 | −1.1 | 아니다(패널 · 목록 뒤) | `comment-panel.tsx` 의 `dynamic` · 패널을 열면 · 올리면 미리 받기 |
| 사람 고르개(칸 편집) | −1.2 | 0 | 아니다 | `editors-lazy.tsx` 의 `PeopleEditorLazy` |
| 속성 추가의 수식 칸 — `formula-editor` 를 정적으로 끌어 BX-2 의 지연(`FormulaEditFormLazy`)이 무색했다 | −1.6 | 0 | 아니다 | `FormulaEditorLazy` |
| 자동화 저장 실패 문구 | −1.6 | 0 | 아니다(실패했을 때) | `table-api.ts` 가 실패 갈래에서만 `import()` |

모듈 합으로는 템플릿 ≈ −17 · 페이지 ≈ −15 인데 실측은 그보다 작다 — **지연 청크가 늘 때마다 공통 청크가 다시 나뉜다**(템플릿 23 → 26 파일). 파일마다 gzip 하므로 작은 파일이 많아지면 압축이 덜 된다. 떼어 내기(커버 통로 · 자동화 문구)는 이 몫이 없다. 단계별 실측: ① 커버 · 편집기 팝업 셋 · 기록 · 웹훅 · 반응 · 사람 · 수식 · teamspace 폼 — 템플릿 −7.2 · 페이지 −4.9 · db −147.1 ② 스위처 메뉴 · 가져오기 창 — 템플릿 −3.6 · 페이지 −4.5 · `/w` −3.6 ③ 자동화 문구 — 템플릿 −0.7(파일 26 → 25).

## db 화면 −151 — 기록 창이 편집기 묶음을 끌고 왔다

db 화면은 피크의 본문 편집기를 지연으로 받는다(BX-1 · `body-editor-lazy.tsx`). 그런데 피크의 머리(`page-content-base.tsx`)가 **기록 단추와 창을 한 모듈로** 끌고 왔고, 창의 읽기 전용 미리보기(`version-preview.tsx`)가 ProseMirror · Yjs · `src/lib/editor` 를 정적으로 끌었다 — 지연 편집기가 받을 것이 거의 남지 않았다. 창을 떼자 그 묶음이 db 첫 JS 에서 통째로 빠졌다. 이제 피크를 처음 열 때 편집기 청크를 받는다(BX-1 이 뜻한 대로). 서버가 피크를 그린 화면(`?p=`)은 그 청크를 `<link rel=preload>` 로 함께 받는다 — 내려받는 양은 같고 하이드레이트가 그 청크를 기다린다.

## 키로 여는 지연 부품 — 미리 받기

블록 메뉴 · 찾기 막대는 단축키로 열고 곧바로 키를 친다. 청크가 아직이면 갱신이 청크를 기다리는 동안(자기 Suspense 경계가 없다 — 위 "주의") 친 키가 편집기로 간다. 그래서 편집기가 쓸 수 있게 된 순간(`perfEditorReady` 자리) 셋을 받아 둔다 — 처음 받는 JS 에서만 빠지고, 여는 때는 대개 이미 와 있다(와 있으면 `React.lazy` 의 기다림은 이미 풀린 약속 하나다). 처음엔 한가할 때(`requestIdleCallback`)로 미뤘는데 막 연 화면은 한가하지 않아 2초까지 밀렸다 — 전체 판의 복사 · 붙여넣기 절(새로고침 직후 핸들을 누르고 곧바로 Esc)에서 Esc 가 편집기로 가고 늦게 선 메뉴가 포커스를 가져가 붙여넣기가 엉뚱한 자리로 갔다.

e2e — 블록 메뉴 · 핸들 클릭 · 복사 절의 핸들 클릭과 `Mod+/` 뒤 고정 `sleep`(또는 곧바로 친 Esc)을 "메뉴가 서고 포커스가 든 뒤"(`menuReady`)로 바꿨다. 다른 지연 부품을 만지는 절은 이미 그 부품(창 · 입력 · 포커스)을 기다린다. 이번에 옮긴 것은 모두 누른 뒤에야 그려진다 — 서버 렌더 · 하이드레이트는 바뀌지 않았다(#657 의 틈이 늘지 않는다).

## 남은 후보

- 템플릿: 열 메뉴(2.5) · 속성 추가(2.3) — 템플릿(행 하나를 세로로)엔 그려지지 않는데 표가 정적으로 끈다. db 표에선 서버가 단추를 그리므로 `dynamic` 으로 감싸면 하이드레이트가 청크를 기다린다 — 단추와 패널을 나눠야 한다(e2e 119곳이 만진다) · `delta-merge`(1.8 — 기록 뷰엔 쓰지 않는다)
- 두 경로: 표 손잡이(`table-controls` 1.6 — 표가 없는 문서엔 필요 없다) · 영상 · 파일 · 북마크 노드 뷰(1.9 · 1.4 · 1.1 — 임베드처럼 껍데기 + 지연 구현으로 나누면 그 블록이 처음 그려질 때 한 번 비어 보인다) · 휴지통 패널(1.2)

---

# 번들 줄이기 3 (BD-3) — 페이지 메뉴 패널 · 사이드바 · 표 손잡이

`[pageId]` 가 448.9 / 450 — 여유 1.1KB 라 이 화면에 닿는 다음 기능이 막혔다. 목표 ≤ 441. 예산은 그대로다(`check-bundle.mjs` 안 건드림). 재는 법은 위와 같다.

## 전 → 후

| 경로 | 전 | 후 | 차 | 예산 |
|---|---:|---:|---:|---:|
| `/w/[workspaceId]/[pageId]` | 448.9 | 437.8 | **−11.1** | 450 |
| `/w/[workspaceId]/db/[databaseId]/templates/[templateId]` | 477.6 | 470.1 | −7.5 | 485 |
| `/w/[workspaceId]/db/[databaseId]` | 342.3 | 332.8 | −9.5 | 520 |
| `/w/[workspaceId]/ai` | 201.7 | 195.2 | −6.5 | 211 |
| `/w/[workspaceId]` · inbox · library · settings · teamspaces(·[id]) | 179.8~186.6 | 173.3~181.7 | −4.5~−6.5 | 230 |
| 편집기 없는 화면(로그인 · 공개 · 초대 · 오프라인 …) | 131.5~137.4 | 그대로 | 0 | 160 |

(`/w` 계열의 전 값은 이 조각을 시작할 때 잰 값 — BD-2 표의 값보다 기능이 쌓여 커져 있었다.)

## 지연으로 옮긴 것 · 떼어 낸 것

문서의 옛 추정(패널 ≈ 7 · 팝업 ≈ 7)은 크게 어긋났다 — 휴지통 이외의 사이드바 팝업(스위처 · 가져오기 · 팀스페이스 폼)은 BD-2 에서 이미 지연이었고, 메뉴 패널의 몸도 각 1~2KB 였다. 실제로 큰 몫은 **단추가 문구 모듈 전체를 끌어오던 것**이었다.

| 무엇 | 어떻게 |
|---|---|
| AI 로 만들기 단추가 문구 모듈 전체(실패 코드 · 초안 · 속성 종류 이름 · `ai-messages` · `property-type-label`)를 끌었다 — 모든 `/w` 화면 ≈ −2.7 | 이름 둘만 `ai-build-labels.ts` 로 떼었다(`ai-build-messages.ts` 가 다시 내보낸다 — 기존 import · 시험 그대로) |
| 사이드바가 `teamspaceIcon` 한 함수 때문에 teamspace 문구 모듈(+ 묶음 후보)을 끌었다 ≈ −1.8 | `teamspace-icon.ts` 로 떼었다(`teamspace-messages.ts` 가 다시 내보낸다) |
| 옮기기 패널의 몸(목록 · 미리보기 확인 · 이동 호출 · `move-messages`) ≈ −2.1 | 단추 · 여닫기 · `register` · `hold` 는 `move-page-control.tsx`, 몸은 `move-picker.tsx`(`dynamic`) |
| 업데이트 패널의 몸(활동 목록 · 탭 · 날짜 서식 · 활동 문구) ≈ −2.0 | 단추 쪽 `page-updates.tsx`, 몸은 `page-updates-panel.tsx` — 마운트 = 연 순간이라 그때 읽는다(효과 안 동기 setState 를 피해 읽기를 `readActivity` 순수 함수로 뺐다) |
| 사이드바 휴지통 목록 ≈ −1.4 | 줄(펼치기 단추)은 `trash-panel.tsx`, 목록은 `trash-list.tsx`(`dynamic`) — 검색어 · 결과 문구는 줄 쪽이 쥐어 접었다 펴도 남는다 |
| 표 손잡이 ≈ −1.6 | `body-popups-lazy.tsx` 의 `TableControlsLazy` — 편집기가 준비되면 `prefetchEditorPopups` 가 함께 받는다 |

## Esc 가 패널보다 먼저 오는 경합

메뉴 패널의 **닫기 약속은 단추 쪽에 남겼다** — `register`(Esc · 바깥 누르기가 부르는 닫기) 와 `hold`(카드가 패널 자리가 되는 것)는 단추가 마운트될 때 이미 걸려 있다. 몸이 로드되기 전에 Esc 를 눌러도 `open` 이 거짓이 되어 몸은 끝내 서지 않는다(늦게 선 패널이 포커스를 가져가는 일이 없다 — BD-2 의 블록 메뉴에서 겪은 것). 몸에는 자기 Esc 처리기만 있고 그것은 메뉴 처리기와 같은 `close` 를 부른다.

## 미리 받기를 건 곳

- 옮기기 · 업데이트 단추: 페이지 메뉴("···")가 열릴 때(`usePageMenuOpen`) · 단추에 올리거나 포커스할 때. 업데이트는 웹훅 칸도 함께.
- 휴지통 줄: 올리거나 포커스할 때.
- 표 손잡이: 편집기가 준비된 순간(`prefetchEditorPopups`).
- AI 로 만들기 · teamspace 아이콘: 지연이 아니라 떼기라 미리 받을 것이 없다.

## 남은 후보

- 코멘트 패널의 몸(`comment-panel` 2.3 + 필드 0.5 + 초안 …) — 본문의 코멘트 표시가 쏘는 이벤트로도 열려 단추와 몸의 상태를 나눠야 한다.
- `skill-control`(1.2) · `share-principals`(1.0 · 공유 패널) · `access-request-messages`(1.0) · `button-messages`(1.2) — 각각 문구 · 보조 모듈이 정적으로 끌린다(같은 "떼기" 로 줄일 수 있는지 `--why` 로 확인).
- 제안 모드(`suggestion-mode` · `suggestion-original` ≈ 5) · 표 플러그인(prosemirror-tables 7.7 — 문서에 표가 생길 때 붙이는 구조가 되면).

---

# 번들 줄이기 4 (BD-4) — 페이지 · 템플릿 경로

BD-3 뒤 기능(ST-1 · ST-2 · DM-1 · DM-2 · VH-2 · TW-1 · IC-1 …)이 쌓여 `[pageId]` 가 446.6 / 450 · 템플릿이 481.9 / 485 였다. 목표 — 페이지 ≤ 438 · 템플릿 ≤ 476. 예산은 그대로다. 재는 법은 위와 같다.

## 전 → 후

| 경로 | 전 | 후 | 차 | 예산 |
|---|---:|---:|---:|---:|
| `/w/[workspaceId]/[pageId]` | 446.6 | 435.4 | **−11.2** | 450 |
| `/w/[workspaceId]/db/[databaseId]/templates/[templateId]` | 481.9 | 475.8 | **−6.1** | 485 |
| `/w/[workspaceId]/db/[databaseId]` | 345.0 | 340.6 | −4.4 | 520 |
| `/w/[workspaceId]` · settings · ai · inbox · library · teamspaces | 174.7~196.6 | 174.7~196.6 | −0.1 이하 | 230 · 211 |
| 편집기 없는 화면 | 131.5~137.4 | 그대로 | 0 | 160 |

실측 쪼개기(템플릿) — 비디오 · 파일 · 북마크 · 단추 문구 · 인라인 미리보기 · 접근 없음 화면을 옮긴 뒤 480.1(−1.8 뿐 — 청크가 갈리는 몫이 모듈 합을 깎는다) → 열 메뉴 · 속성 추가의 껍데기 + 몸 분리 475.7(−4.4). 페이지는 앞의 묶음만으로 −11.3(열 메뉴 · 속성 추가는 페이지에 없다).

## 지연으로 옮긴 것 · 떼어 낸 것

KB 는 옮기기 전 빌드에서 `--cut` 으로 잰 어림(모듈 합)이다. 실측은 청크가 갈리는 몫 때문에 그보다 작다.

| 무엇 | 어림 KB | 어떻게 |
|---|---:|---|
| 인라인 데이터베이스 미리보기의 칸 글자 만들기 — `inlinePreviewOf` 하나가 칸 서식 · 속성 종류 · 필터 · rollup 함수(`cell-format` · `property-types` · `filter` · `rollup-functions` · `view-columns`)를 끌었다 | 페이지 ≈ −7.3 | **떼기** — `inline-preview-rows.ts` 로 떼고 `body-editor.tsx` 가 처음 읽을 때 `import()`(캐시 · 상수는 `inline-preview.ts` 에 그대로) |
| 접근 권한 없음 화면(`no-access` · 요청 메시지 칸 · `access-request-messages` · `notice-back`) — 권한 있는 사람의 첫 JS 에도 들었다 | 페이지 ≈ −4.5 | **지연** — `no-access-lazy.tsx`(`next/dynamic` · 서버 렌더 그대로 · 이 화면일 때만 청크를 서버가 미리 받는다) · 페이지 · 피크 · db 화면이 쓴다 |
| 비디오 · 파일 · 북마크 블록 노드 뷰(올리기 · 폭 손잡이 · 카드 · 입력칸) | 페이지 ≈ −5 · 템플릿 ≈ −5 | **지연** — `lazy-block-views.ts` 의 껍데기(임베드와 같다: 틀 `figure` 먼저 · 구현은 `mountVideo` · `mountFile` · `mountBookmark` 이 그 틀에 그린다) |
| 단추 실행 결과 문구(`button-messages`) | 페이지 ≈ −1.5 · 템플릿 ≈ −1.4 | **지연** — `body-editor.tsx` · `table-api.ts` 가 실패 · 결과를 만들 때 `import()` |
| 열 머리 메뉴 · 속성 추가 — 템플릿은 그리지 않는데 표가 정적으로 끌었다 | 템플릿 ≈ −5.7 | **지연(몸만)** — `column-controls-lazy.tsx` 의 껍데기 단추 + `React.lazy` 몸(`defaultOpen` 으로 누름을 이어받는다) |

## 열 메뉴 · 속성 추가 — `next/dynamic` 이 아니라 껍데기 + 몸

BD-2 가 "단추와 패널을 나눠야 한다"고 적은 바로 그 후보다. 처음엔 `next/dynamic` 으로 둘을 통째로 감쌌다(템플릿 −6.6). 그런데 표 화면(W8-b)의 e2e 3개가 떨어졌다(OR 필터 줄 · 규칙 지우기 · 내보내기 패널) — 표 머리의 하이드레이트가 청크를 기다려 그 틈에 누른 것이 사라졌다. 정적으로 되돌리자 통과했다(72 / 72). 그래서 **단추는 정적으로 두고 몸만** 지연한다: 껍데기는 같은 모양의 단추 하나(서버 렌더 · 곧바로 하이드레이트)이고, 누르면 몸이 `defaultOpen` 으로 마운트되어 이어받는다(받는 동안은 같은 단추가 `Suspense` 의 fallback). 표가 마운트되면 곧바로 청크를 미리 받고, **받아 둔 뒤의 누름은 `React.lazy` 를 거치지 않고 그 자리에서 몸을 그린다**(`lazy` 는 받아 둔 뒤에도 첫 렌더가 한 틱 늦어, 누르고 곧바로 항목을 찾는 e2e — 이름 바꾸기 · 지우기 · 수식 편집 — 이 5개 절에서 떨어졌다). 템플릿엔 이 부품이 없으니 받지 않는다. 교훈: **서버가 그리고 e2e 가 곧바로 만지는 부품 옆에 `next/dynamic` 을 걸면 안 된다 — 단추 쪽을 지연시키지 말고 몸만 지연한다.**

## 미리 받기를 건 곳

- 비디오 · 파일 · 북마크: 편집기가 준비된 순간(`prefetchEditorPopups` → `prefetchBlockViews`). 그 전에 그려진 블록은 틀만 서고 한 번 비어 보일 수 있다(임베드와 같다).
- 열 메뉴 · 속성 추가: 표 머리가 마운트될 때.
- 접근 없음 · 인라인 미리보기 · 단추 문구: 미리 받지 않는다(드문 화면 · 실패 갈래 · 읽는 순간 청크를 함께 기다리는 비동기 길).

## 남은 후보

- 공유 패널(`share-panel` 2.2 + `share-principals` 1.5 + `guest-request-messages` 1.0 ≈ 4.6) · 코멘트 패널의 몸(≈ 3.9) — 단추 · 열림 상태와 몸을 나눠야 한다(본문 이벤트 · `?share=1` 로 연 채 시작).
- 동기화 블록(`synced-block` 2.3 + 노드 뷰 1.5 + 블록 0.7 ≈ 4.6 — 편집기의 `excludedAt` 도 쓴다) · 제안 모드 ≈ 3.3 · 표 플러그인 7.7(`CellSelection` 을 클립보드가 쓴다).
- 템플릿: `delta-merge`(1.7 — `mergeDelta` 만 비동기 길이고 장부 함수는 렌더가 쓴다) · `filter-draft`(1.6 — `sortFirst` 하나) · `new-row-menu`(3.2) · 수식 함수(3.7).
- `skill-control`(1.2) · `document-icon`(0.7).

---

# 번들 줄이기 5 (BD-5) — 페이지 · 템플릿 경로

ST-5 · ST-6 뒤 `[pageId]` 가 436.2 / 450 · 템플릿이 476.3 / 485 였다. 목표 — 각각 약 8KB 이상. 예산은 그대로다. 재는 법은 위와 같다.

## 전 → 후

| 경로 | 전 | 후 | 차 | 예산 |
|---|---:|---:|---:|---:|
| `/w/[workspaceId]/[pageId]` | 436.2 | 423.5 | **−12.7** | 450 |
| `/w/[workspaceId]/db/[databaseId]/templates/[templateId]` | 476.3 | 468.2 | **−8.1** | 485 |
| `/w/[workspaceId]/db/[databaseId]` | 341.8 | 331.5 | −10.3 | 520 |
| `/w/[workspaceId]` · inbox · library · teamspaces · settings · ai | 174.8~196.6 | 174.8~196.7 | 0~+0.1 | 230 · 211 |
| 편집기 없는 화면 | 131.5~137.4 | 그대로 | 0 | 160 |

(`/w` 계열의 +0.1 은 공통 청크 구성 잡음이다 — 새 코드가 든 것이 아니다.)

## 지연으로 옮긴 것 · 떼어 낸 것

단계별 실측(각 단계 뒤 빌드)은 모듈 합 어림보다 작다 — 청크가 갈리는 몫이다(위 BD-2 와 같다).

| 무엇 | 실측 | 어떻게 |
|---|---|---|
| 공유 패널의 몸 — 목록 · 조작 · 문구 모듈 셋(`share-principals` · `access-request-messages` · `guest-request-messages`) | 페이지 −5.6 | **지연(몸만)** — `share-panel-control.tsx`(단추 · 여닫기 · Esc · `role=dialog` 틀 — 서버 렌더) + `share-panel.tsx` 의 `SharePanelBody`(`next/dynamic` · 틀 안에 "불러오는 중…"). 몸은 마운트될 때 목록을 읽는다. 단추에 올리거나 포커스하면 미리 받는다 |
| 코멘트 패널의 몸 — 목록 · 답글 · 멘션 이름 · 쓰기 칸 · `comment-field` · 문구 | 페이지 −3.8 | **지연(몸만)** — `comment-panel-control.tsx`(단추 · 열린 수 · 여닫기 · Esc · **본문의 코멘트 표시가 쏘는 두 이벤트** · 틀) + `comment-panel.tsx` 의 `CommentPanelBody`. 열림 · 해결됨 탭 · 눌러 들어온 스레드(`focus.tick`)는 단추 쪽이 쥐어 몸에 내려 준다 — 이벤트는 몸이 오기 전에도 놓치지 않는다 |
| 블록 핸들 · 드래그 가이드(`block-gutter` + `block-handle` — 블록 메뉴를 여는 `Mod+/` 통로도 이것이 채운다) | 페이지 −3.3 · 템플릿 −3.4 | **지연** — `body-popups-lazy.tsx` 의 `BlockGutterLazy` · 편집기가 준비되면 곧바로 받는다(`prefetchEditorPopups`) |
| 필터 초안 모듈(`filter-draft` 1.6)이 `sortFirst` 한 함수 때문에 표에 실렸다 | 템플릿 — 아래 셋 합쳐 −3.7(476.3 → 472.6 · 모듈 합 어림 ≈ 1.6) | **떼기** — `lib/database/sort-first.ts`(`filter-draft.ts` 가 다시 내보낸다 — 기존 import · 시험 그대로) |
| 버튼 칸의 결과 문구(`button-messages`) | (위와 합쳐) 어림 ≈ 1.4 | **지연** — `button-cell.tsx` 가 누른 뒤 답이 오면 `import()`(받지 못하면 busy 만 풀고 끝) |
| `New ▾` 목록의 🔁 요약 줄(`repeat-summary` 0.9 + 줄 0.4) | (위와 합쳐) 어림 ≈ 1.3 | **지연** — `new-row-menu.tsx` 의 `dynamic`(`ssr:false`) · 목록을 여는 순간 받기 시작한다 |
| 자동화 API 여섯 함수 | 템플릿 −0.3 | **떼기** — `table-api-automation.ts`(타입은 `table-api.ts` 에 그대로 — 타입은 번들에 들지 않는다) · 패널 · 편집기만 부른다 |
| 데이터 소스 · 템플릿 만들기/지우기 · 버튼 액션 API | 템플릿 −0.3 | **떼기** — `table-api-admin.ts`(뷰 탭의 "소스 지우기"는 `import()`) |
| 도구줄의 검색 칸(`ViewSearch`) | 템플릿 −0.5 | **떼기** — `view-search-box.tsx`(`view-search.tsx` 는 `SearchEmpty` · `useSetSearch` 만) |

`table-api.ts` 는 `import * as api` 로 통째로 들어온다(Turbopack 이 이름공간 가져오기의 안 쓰는 내보내기를 걷어 내지 않는다 — 템플릿 첫 JS 에서 웹훅 · 자동화 주소 문자열이 보였다). 그래서 지연 패널만 쓰는 함수 무리는 떼어야 빠진다.

## 미리 받기를 건 곳

- 공유 · 코멘트 단추: 올리거나 포커스할 때(몸). 코멘트는 몸이 마운트될 때 반응 줄도(BD-2 그대로).
- 블록 핸들: 편집기가 준비된 순간(`prefetchEditorPopups`에 `./block-gutter` 추가).
- 🔁 요약 줄: `New ▾` 를 여는 순간. 버튼 결과 문구: 미리 받지 않는다(답이 온 뒤의 길).

## 버린 후보와 이유

- 표 플러그인(prosemirror-tables 7.7) — `tableEditing()` · `CellSelection`(클립보드)이 편집기 생성 · 붙여넣기 길에 박혀 있다. 표가 있는 문서를 여는 순간 필요하다.
- 동기화 블록(4.6) · 제안 모드(3.6) — 편집기 플러그인 · 클립보드 · 핸들 · 슬래시 메뉴가 같은 모듈의 함수(`excludedAt` · `planSyncedPaste` …)를 동기로 부른다. 쪼개려면 플러그인 구성을 바꿔야 한다.
- `New ▾` 전체(3.2) · `delta-merge`(1.9) — 표의 서버 렌더 단추 옆에 `dynamic` 을 걸면 하이드레이트가 청크를 기다린다(BD-4 의 교훈) · `mergeDelta` 는 동기로 불리고 반환값으로 다음 갈래를 정한다.
- 수식 함수 · 파서(≈ 9) — 표가 수식 칸을 처음 그릴 때 계산한다.
- 검색 오버레이(4.4) · 사이드바(5.3) — 연 상태 · 복사 단축키 · 알림이 한 컴포넌트에 얽혀 있고 이미 BD-1~3 이 나눌 만한 것을 나눴다. (검색 오버레이는 BD-7 이 나눴다 — 아래.)

## 측정 도구에 대한 주의

`bundle-breakdown.mjs` 는 분석 청크를 **크기가 가까운 것**과 잇는다 — 첫 JS 에 없는 모듈이 섞여 보일 수 있다(오프라인 동기 모듈 3.5KB 가 템플릿 목록에 올랐지만 실제 첫 파일들에는 없었다 · `import()` 로만 닿는 비동기 청크). 후보를 고를 때 `--cut` 숫자만 믿지 말고 **빌드 뒤 `check:bundle` 의 실측**으로 확인한다.

## 남은 후보

- 템플릿 · 페이지 공통: 동기화 블록 · 제안 모드 · 표 플러그인(위) — 플러그인 구성을 "문서에 그 노드가 생길 때 붙이는" 구조로 바꾸는 별도 조각이 필요하다.
- 템플릿: 표의 비 `record` 전용 부품(`reminder-bell` 1.3 · `calculation-cell` 0.7 · `row-drag` 0.6 · `column-resize-handle` 0.7 · `row-menu-button` 0.8 …)은 합쳐 ≈ 5KB 지만 서버가 그리는 표 옆이라 껍데기 + 몸 분리가 필요하다.
- `table-api.ts` 의 남은 큰 무리: 옵션 · 롤업 · 수식 · 뷰 설정 함수(표의 메뉴 몸이 부른다).

# 번들 줄이기 6 (BD-6) — Node 의 `Buffer` 호환 코드

CB-1 뒤 템플릿이 485.0 / 485 였다 — 다음 조각이 아무것도 더할 수 없는 상태. 재는 법은 위와 같다.

## 전 → 후

| 경로 | 전 | 후 | 차 | 예산 |
|---|---:|---:|---:|---:|
| `/w/[workspaceId]/db/[databaseId]/templates/[templateId]` | 485.0 | 478.2 | **−6.8** | 485 |
| `/w/[workspaceId]/[pageId]` | 436.8 | 430.2 | **−6.6** | 450 |
| `/w/[workspaceId]/db/[databaseId]` | 356.6 | 349.0 | **−7.6** | 520 |

## 왜 들어 있었나

화면에서 닿는 모듈이 `Buffer` 라는 이름을 한 번이라도 쓰면 Turbopack 이 `next/dist/compiled/buffer`(gzip 6.8KB)를 말없이 끼워 넣는다. 셋이 부르고 있었다 —
코멘트 앵커의 base64(`comment/anchor.ts`) · 올린 파일의 이름 길이(`file/limits.ts` 의 `Buffer.byteLength`) · Yjs 가 쓰는 `lib0/buffer` 의 Node 전용 가지(브라우저에서는 불리지 않는다).
앞의 둘은 `btoa` · `atob` · `TextEncoder` 로 바꿨고, 셋째는 남의 코드라 `next.config.ts` 의 `turbopack.resolveAlias` 로 브라우저 묶음에서만 빈 모듈(`src/lib/perf/no-buffer.ts`)로 바꿨다.

- 별칭의 열쇠는 `next/dist/compiled/buffer` 다. `buffer` · `node:buffer` 로는 걸리지 않는다(시험했다) — Next 를 올릴 때 이 경로가 바뀌면 호환 코드가 되돌아오고, 아래 검사가 잡는다.
- 화면 코드가 `Buffer` 를 쓰면 실행 중에 던지므로 `check:bundle` 이 **지연 청크까지 전부** 훑어 막는다(`bufferUses` — `lib0` 의 그 가지 하나만 놓아 준다).

---

# 번들 줄이기 7 (BD-7) — 검색 창의 몸과 성능 보고기

템플릿이 484.5 / 485 였다. 처음 화면에 필요 없는 것 둘이 모든 `/w` 화면에 실려 있었다 — 검색 오버레이와 성능 보고기(`next/web-vitals` 포함). 목표는 템플릿 < 475 · 페이지 < 426. 예산은 그대로다.

## 전 → 후

| 경로 | 전 | 후 | 차 | 예산 |
|---|---:|---:|---:|---:|
| `/w/[workspaceId]/db/[databaseId]/templates/[templateId]` | 484.5 | 476.9 | **−7.6** | 485 |
| `/w/[workspaceId]/[pageId]` | 435.2 | 427.7 | **−7.5** | 450 |
| `/w/[workspaceId]/db/[databaseId]` | 352.7 | 342.7 | −10.0 | 520 |
| `/w/[workspaceId]` · inbox · library · settings · teamspaces(·[id]) | 177.3~186.4 | 167.1~176.3 | −10.1~−10.2 | 230 |
| `/w/[workspaceId]/ai` | 199.2 | 189.0 | −10.2 | 211 |

목표에는 템플릿 1.9 · 페이지 1.7 이 모자란다. 모듈마다 따로 압축해 잰 어림(9.2 + 4.3)은 실측보다 크다 — 남는 껍데기(`search-overlay.tsx` ≈ 2.0)와 신호 · 받기 모듈이 있고, 청크가 갈리는 몫이 있다. 분석 목록(페이지 화면)에는 몸 · 보고기 · `web-vitals` · 작업 줄 맞추기(`command-actions`)가 남아 있지 않다.

## 어떻게

- **검색 창 = 껍데기 + 몸.** `search-overlay.tsx`(열림 · 여는 키 · 포커스 · 창의 틀 · 입력 칸과 검색어 · 링크 복사 · 알림) + `search-overlay-body.tsx`(필터 · 정렬 · 결과 · 작업 · 키 처리 · 질의 · 검색 기록). 사이드바와 껍데기가 함께 쓰는 것은 `search-shared.ts`. 입력 칸은 몸이 도착해도 다시 만들지 않는다. `pageIdInPath` 는 `lib/search/page-id-in-path.ts` 로 떼었다.
- `next/dynamic` 을 쓰지 않고 `import()` 를 직접 부른다 — `React.lazy` 는 한 번 실패한 것을 붙들고 오류 경계로 넘긴다. 받지 못하면 창 안에 한 줄을 세우고 다시 열 때 다시 받는다. 받아 둔 뒤에는 창과 몸이 한 그림에 선다.
- **미리 받기:** 하이드레이션 뒤 한가할 때(`requestIdleCallback` · 상한 5초) · 사이드바의 검색 단추에 올리거나 포커스할 때.
- **성능 보고기 = 신호 + 보고기.** `lib/perf/perf-signals.ts`(본문 편집기가 부른다 · 먼저 온 신호 보관) + `perf-reporter.tsx`(`perf-reporter-lazy.tsx` 가 `dynamic(ssr:false)` 로 · 비율 0 이면 받지 않는다).

## 달라진 것 · 남은 후보

- 보고기가 서기 전에 화면을 떠나면 그 읽기의 측정은 남지 않는다(전에는 하이드레이션 때부터 들었다).
- 몸을 한 번도 받지 못한 채 끊기면 검색 창의 작업 줄(테마 · 사이드바 접기)도 서지 않는다.
- 남은 후보는 위(BD-5 · BD-6)의 것과 같다 — 동기화 블록 · 제안 모드 · 표 플러그인 · 수식 함수.
