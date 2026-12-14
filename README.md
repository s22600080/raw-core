# RAW-CORE

대학생용 공고 모음: 원문 그대로 보기 + 내 조건 매칭 + 공고별 AI 질의.

## 실행 (Node 18 이상, 설치할 패키지 없음)
    export ANTHROPIC_API_KEY=sk-ant-...   # 없어도 실행됨 (채팅/자동 조건 추출만 꺼짐)
    node server.js                        # http://localhost:3000

## 실제 공고 수집
1. `sources.json` 에 RSS/Atom URL 추가, `"enabled": true`
   - `fetchBody: true` 면 링크 페이지 본문까지 가져와 원문으로 저장
   - `category` 를 지정하면 자동 분류 대신 그 값을 사용
2. 화면의 SYNC 버튼 또는 `node collector.js`
3. 새 공고는 Claude가 분류·마감일·지원조건(학년/GPA/소득분위/직군/스킬)을 JSON으로 추출 (키 없으면 키워드 휴리스틱)
   - 추출 모델 변경: `RAWCORE_MODEL=...`

## 데이터
- `data/items.json` : 수집 결과 (처음 실행 시 `data/seed.json` 예시 7건으로 생성, 날짜는 오늘 기준)
- 프로필/읽음 상태는 브라우저 localStorage 에 저장

## 알아둘 점
- 서버는 127.0.0.1 에만 바인딩됩니다 (외부 공개용 아님).
- AI 답변은 공고 원문 + 프로필만 근거로 하도록 지시돼 있지만, 중요한 신청 전에는 원문/원본 링크를 꼭 확인하세요.
- AI 채팅을 쓰면 질문, 공고 원문, 입력한 프로필(학년·전공·GPA·소득분위·직군·스킬 등)이 Anthropic API로 전송됩니다. 민감한 정보는 입력하지 마세요.
- `data/items.json` 이 손상되어 읽을 수 없으면 `data/items.json.corrupt-<시각>` 으로 옮겨 보존한 뒤 예시 데이터로 새로 만듭니다.

## 공개 저장소 안내
- 이 `main` 브랜치는 로컬 프로토타입이며, 기본 서버 설정은 `127.0.0.1` 전용입니다.
- Vercel 데모(https://raw-core.vercel.app)는 이 `main` 코드가 아니라 `vercel-deploy` 브랜치의 별도 구현(`api/`, `lib/`, `vercel.json`)으로 배포되어 있습니다. 데모 공고는 예시 데이터입니다.
- `data/seed.json`의 공고는 예시이며 실제 모집 정보가 아닙니다. 실제 신청 전에는 반드시 원문과 출처를 확인하세요.
- `ANTHROPIC_API_KEY`는 환경변수로만 설정하고 저장소에 올리지 마세요. 생성되는 `data/items.json`도 개인 실행 데이터라 저장소에서 제외합니다.
- 라이선스: 지정하지 않음 (열람용; 재사용 허가는 별도 확인 필요).