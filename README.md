# RAW-CORE (Vercel 배포용)
> **Live demo:** https://raw-core.vercel.app — 예시 데이터만 표시합니다 (AI/영구 저장 비활성화).

구조: `public/`(정적 화면) + `api/`(서버리스 함수 3개) + `lib/`. 빌드 단계 없음, 의존성 없음.

## 배포 순서
1. 이 폴더를 GitHub 저장소에 올린다. (또는 `npx vercel` 로 바로 배포)
2. vercel.com → Add New → Project → 저장소 선택 → Framework Preset 은 **Other** 그대로 → Deploy
3. **Storage 연결**: Project → Storage → Marketplace 에서 **Upstash Redis** 생성/연결
   (`KV_REST_API_URL`, `KV_REST_API_TOKEN` 이 자동 주입됨. 이게 없으면 예시 데이터만 보이고 수집 결과는 저장되지 않음)
4. **환경변수** (Settings → Environment Variables, `.env.example` 참고)
   - `ANTHROPIC_API_KEY` : AI 채팅 + 공고 자동 구조화
   - `SITE_PASSWORD`     : `ANTHROPIC_API_KEY` 사용 시 반드시 설정. 미설정 상태에서는 API가 공개되어 크레딧이 소진될 수 있음
   - `CRON_SECRET`       : 임의의 긴 문자열. 매일 06:00(KST) 자동 수집 인증용
5. 환경변수 추가 후 **Redeploy**.
6. `sources.json` 에 RSS/Atom URL 추가 + `"enabled": true` → push (자동 재배포) → 화면의 SYNC 또는 크론이 수집

## 로컬 실행
    node dev-server.js        # http://localhost:3000  (Redis 없으면 data/items.json 파일 사용)

## 동작 메모
- Hobby 요금제의 Cron 은 하루 1회까지라 `vercel.json` 이 매일 1회(UTC 21:00)로 설정돼 있음. Pro 에서는 주기를 줄일 수 있음.
- 한 번의 동기화는 새 공고를 최대 12건까지 처리하고 나머지는 다음 동기화로 넘김(함수 실행시간 제한 대비).
- 수동 SYNC 는 5분에 한 번만 실행됨. 저장 공고는 최근 120건 유지.
- 프로필/읽음 표시는 각자 브라우저(localStorage)에 저장됨.

## 공개 및 개인정보 안내
- `data/seed.json`의 공고는 예시이며 실제 모집 정보가 아닙니다. 실제 신청 전 원문과 출처를 확인하세요.
- 프로필/읽음 정보는 브라우저 `localStorage`에 저장됩니다. AI 기능을 켜면 질문과 프로필 일부가 Anthropic API로 전송됩니다. 민감한 개인정보는 입력하지 마세요.
- `ANTHROPIC_API_KEY`를 설정하기 전 `SITE_PASSWORD`도 설정하세요. 실제 키와 비밀번호는 Vercel 환경변수에만 저장하고 저장소에 커밋하지 마세요.
- 라이선스: 지정하지 않음 (열람용; 재사용 허가는 별도 확인 필요).