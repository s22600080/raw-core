# RAW-CORE

대학생 공고 모음: 원문 그대로 보기 + 내 조건 매칭 + 공고별 AI 질의.

> **Live demo:** https://raw-core.vercel.app — 저장소가 연결되지 않은 상태라 예시 데이터만 표시합니다 (AI/영구 저장 비활성화).

구조: `public/`(정적 화면) + `api/`(서버리스 함수 3개) + `lib/` + `data/`. 빌드 단계 없음, 의존성 없음.
(2026-12-14 이전의 `server.js`·`collector.js` 단일 서버 구현은 같은 기능의 `dev-server.js`·`api/`·`lib/`로 대체했습니다. 이력에는 남아 있습니다.)

## 로컬 실행

    node dev-server.js        # http://localhost:3000  (Redis 없으면 data/items.json 파일 사용)
    export ANTHROPIC_API_KEY=sk-ant-...   # 선택: 채팅·자동 조건 추출 켜짐

## 실제 공고 수집

1. `sources.json` 에 RSS/Atom URL 추가, `"enabled": true`
   - `fetchBody: true` → 링크 페이지 본문까지 가져와 공고 본문으로 사용
   - `category` → 지정하지 않으면 자동 분류, 지정하면 그 값을 사용
2. 화면의 SYNC 버튼 또는 `POST /api/sync` (로컬), 배포에서는 크론이 하루 1회 실행
3. 새 공고는 Claude가 분류·마감일·지원 조건(학년/GPA/소득분위/직군/스킬)을 JSON으로 추출 (키가 없으면 키워드 기반 휴리스틱)
   - 추출 모델 변경: `RAWCORE_MODEL=...`

## 배포 (Vercel)

1. vercel.com → Add New → Project → 저장소 선택 → Framework Preset 은 **Other** 그대로 → Deploy
2. **Storage 연결**: Project → Storage → Marketplace 에서 **Upstash Redis** 생성/연결
   (`KV_REST_API_URL`, `KV_REST_API_TOKEN` 이 자동 주입됨. 이게 없으면 예시 데이터만 보이고 수집 결과는 저장되지 않음)
3. **환경변수** (Settings → Environment Variables, `.env.example` 참고)
   - `ANTHROPIC_API_KEY` : AI 채팅 + 공고 자동 구조화
   - `SITE_PASSWORD`     : `ANTHROPIC_API_KEY` 사용 시 반드시 설정. 미설정 상태에서는 API가 공개되어 크레딧이 소진될 수 있음
   - `CRON_SECRET`       : 임의의 긴 문자열. 매일 06:00(KST) 자동 수집 인증용
4. 환경변수 추가 후 **Redeploy**.
5. `sources.json` 에 RSS/Atom URL 추가 + `"enabled": true` → push (자동 재배포) → 화면의 SYNC 또는 크론이 수집

## 데이터

- `data/items.json` : 수집 결과 (처음 실행 시 `data/seed.json`의 예시 7건으로 생성, 실제 오늘 공고 아님)
- 읽음/프로필/저장 상태는 브라우저 `localStorage`에 저장

## 동작 메모

- Hobby 요금제의 Cron 은 하루 1회까지라 `vercel.json` 이 매일 1회(UTC 21:00)로 설정돼 있음. Pro 에서는 주기를 줄일 수 있음.
- 한 번의 동기화는 새 공고를 최대 12건까지 처리하고 나머지는 다음 동기화로 넘김(함수 실행시간 제한 대비).
- 수동 SYNC 는 5분에 한 번만 실행됨. 저장 공고는 최근 120건 유지.
- `data/items.json`이 깨져 읽을 수 없으면 `data/items.json.corrupt-<시각>`으로 옆에 보존한 뒤 예시 데이터로 새로 만든다. 손상 파일은 지우지 않는다.

## 주의

- 서버는 `127.0.0.1`에서만 바인딩됩니다 (로컬 개발; 외부 공개용 아님). 배포는 Vercel 서버리스 함수가 담당합니다.
- AI 답변은 공고 원문 + 프로필만 근거로 하도록 지시하되, 중요한 요청 전에는 원문/출처 링크를 꼭 확인하세요.
- AI 채팅에는 화면의 질문, 공고 원문, 입력한 프로필(학년·전공·GPA·소득분위·직군·스킬 등)이 Anthropic API로 전송됩니다. 민감한 개인정보는 입력하지 마세요.
- `ANTHROPIC_API_KEY`는 환경변수로만 설정하고 저장소에 올리지 마세요. 생성되는 `data/items.json`은 개인 실행 데이터라 저장소에서 제외됩니다.
- `data/seed.json`은 공고 예시이며 실제 모집 정보가 아닙니다. 실제 신청 전에 반드시 원문과 출처를 확인하세요.
- 라이선스: 지정하지 않음 (열람용; 재사용 허가는 별도 확인 필요).
