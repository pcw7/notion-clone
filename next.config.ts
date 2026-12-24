import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PDF 파서(FI-2 · `src/lib/ai/pdf-text.ts`) — 서버 번들에 싣지 않고 Node 가 node_modules 에서 그대로 읽는다. unpdf 는 묶은 pdf.js 를
  // 자기 이름으로 늦게 부르고(`import("unpdf/pdfjs")`) 패키지 imports(`#pdfjs-decoders`)를 쓴다 — 번들러를 거치지 않으면 단위 시험과 같은 길이다.
  serverExternalPackages: ["unpdf"],
  // 브라우저 묶음에서만 — Yjs(`lib0/buffer`)의 Node 전용 가지 때문에 편집기의 첫 JS 에 끼던 `Buffer` 호환 코드 6.8KB 를 뺀다(BD-6 · 까닭은 그 파일 머리)
  turbopack: { resolveAlias: { "next/dist/compiled/buffer": { browser: "./src/lib/perf/no-buffer.ts" } } },
  // 측정 빌드에서만(LP-1 · `PERF_SOURCEMAPS=1 npm run build`) — 측정 판이 CPU 프로파일을 패키지별로 묶으려고 쓴다. 평소 빌드 · CI 는 그대로(꺼짐).
  productionBrowserSourceMaps: process.env.PERF_SOURCEMAPS === "1",
};

export default nextConfig;
