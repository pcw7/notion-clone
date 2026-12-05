/**
 * 프로퍼티 타입의 이름 라벨 — 화면 어디서나 같은 글이다(표 머리 · 속성 추가 · AI 로 데이터베이스 만들기의 미리보기).
 *
 * 순수 모듈이다 — 무거운 클라이언트 파일(`cell-view.tsx`)에 두면 가벼운 화면이 같은 글을 쓰려고 복사하게 된다(BA-2 에서 그랬다).
 */

import type { AppPropertyType } from './property-types.ts'

export const TYPE_LABEL: Readonly<Record<AppPropertyType, string>> = {
  title: '제목',
  rich_text: '텍스트',
  number: '숫자',
  select: '선택',
  status: '상태',
  checkbox: '체크박스',
  date: '날짜',
  people: '사람',
  multi_select: '다중 선택',
  url: 'URL',
  email: '이메일',
  phone_number: '전화',
  files: '파일과 미디어',
  place: '장소',
  created_time: '만든 시각',
  created_by: '만든 사람',
  last_edited_time: '마지막 편집 시각',
  last_edited_by: '마지막 편집 사람',
  relation: '관계형',
  rollup: '롤업',
  formula: '수식',
  unique_id: 'ID',
  button: '버튼',
  verification: '검증',
}
