import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // 링크는 `@/app/link` 로 — 보이는 링크마다 미리받지 않는다(HANDOFF §3.2-271 · 10n-7). 그 파일만 `next/link` 를 감싼다.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/app/link.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/link",
              message: "@/app/link 를 쓴다 — 보이는 링크마다 미리받기하면 화면이 다시 그려질 때마다 서버 요청이 나가고, 떠날 때 끊겨 오류가 찍힌다(HANDOFF §3.2-271).",
            },
          ],
        },
      ],
    },
  },
  // 복사는 `copyText` 하나로 — `navigator.clipboard` 는 https · localhost 에만 있다. 직접 부른 열 곳이 같은 네트워크의 다른 기기에서 조용히 안 됐다(FX-29).
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/editor/copy-text.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "navigator", property: "clipboard", message: "copyText(@/lib/editor/copy-text)를 쓴다 — 보안 연결이 아닌 주소에서도 복사된다." },
      ],
    },
  },
  // 몇 칸을 빼고 나머지를 받는 것(`const { a, ...rest } = x`)의 `a` 는 쓰지 않는 변수가 아니다. 경고는 `--max-warnings 0` 이 실패로 만든다(HC-15).
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    rules: { "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
