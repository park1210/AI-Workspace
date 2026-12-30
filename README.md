# AI 협업 인계 실험 v0.2
Windows의 기본 Node.js 22.15.0과 Node.js 24.22.3에서 테스트했습니다. Node.js 22.15.0에서는 SQLite가 반환할 행이 있는지 EXPLAIN으로 판별합니다. 실험적 기능 경고가 표시될 수 있습니다.

## 로컬 실행
별도 패키지나 키 없이 실행할 수 있습니다.
- `run.cmd` 또는 `node start.mjs`로 모의 계정 세 개의 초안, 검토, 수정안을 확인합니다.
- `mock.cmd` 또는 `npm run mock`으로 Gemini 응답을 모의 처리합니다. 네트워크로 Google에 접속하지 않습니다. 검토 결과를 원문에 한 번만 등록하고 종료합니다.
- `npm test`로 자동 데모와 Gemini 모의 데모 각 7개 항목, 별도 테스트 3개를 실행합니다.

## 선택 사항 — Gemini 실제 호출
실제 API 호출은 아직 검증하지 않았습니다. [Google AI Studio](https://aistudio.google.com/apikey)에서 무료 등급을 확인한 뒤 `.env.example`을 `.env`로 복사해 GEMINI_API_KEY 값을 입력합니다. 같은 이름의 환경변수가 우선합니다. 키를 채팅이나 Git에 올리지 마세요.

`gemini.cmd` 또는 `npm run gemini`를 실행하면 고정 예시 “초안: CNN과 Transformer를 학습한다.”와 검토 지시문을 gemini-3.1-flash-lite로 한 번 전송합니다. 응답은 로컬 모의 검토자 계정이 등록합니다. Google 계정 신원 인증이나 자동 수정은 포함하지 않습니다. 민감한 자료를 입력하지 마세요.

실패 포함 UTC 하루 5회로 제한하고 30초 후 요청을 중단합니다. 자동 재시도는 없습니다. 이 제한은 이 폴더의 로컬 기록에만 적용되며 Google의 무료 한도나 결제 상태를 확인하지 않습니다. `.local/usage.sqlite`의 calls 테이블에는 시각, 모델, 상태, 제공된 입력 및 응답 토큰 수만 기록합니다. 키와 본문은 기록하지 않습니다.

## 직접 검토하기
1. manual.cmd를 실행하거나 `node start.mjs --manual`을 실행합니다.
2. 3 PASS 이후 서버가 중단됩니다. 이때 터미널은 닫지 마세요. 새로 생긴 exchange- 폴더를 엽니다.
3. job.json에 담긴 가상의 초안만 보고 검토합니다. 원하면 별도 AI 대화에서 초안에 대한 한 문장 피드백을 받아도 됩니다.
4. result.json을 UTF-8로 열고 feedback의 문자열만 한 줄로 변경합니다. id는 그대로 두세요. 따옴표와 줄바꿈은 JSON 규칙을 따릅니다.
5. 저장 후 터미널에서 Enter를 누릅니다. 가상 뮤즈 계정으로 올라온 의견을 확인합니다. 수동 모드에서는 자동 수정안은 생략합니다.
6. 실험 후 exchange- 폴더는 직접 삭제하세요. 각 실행은 새 임시 DB로 시작하며 테스트 종료 시 DB는 삭제됩니다.

## 구현 및 범위
AgenticsWorks/AgentPeerChat https://github.com/AgenticsWorks/AgentPeerChat/tree/9edfadf1ba5ba4ed4268f453fefde9f9e49f11d6 에서 서버 API, SQLite 어댑터, SQL 마이그레이션 18개를 발췌했습니다. MIT 고지는 LICENSE에 포함됩니다.
Node 직접 실행용으로 모듈 경로와 버전 참조를 수정하고 브라우저 푸시는 비활성화했습니다. UI와 Cloudflare 전용 엔트리는 포함하지 않았습니다.
relay.mjs는 명시적으로 허용한 단일 검토 건의 인계, 담당자와 대화방 멤버 확인, 원문 연결, 결과 중복 및 충돌 검사를 구현합니다.
demo.mjs는 실제 루프백 HTTP API와 임시 SQLite를 사용합니다. 응답 등록 직후 장애를 주입하여 같은 키로 다시 전송하고 원문에 달린 답변 수를 검증합니다.
AI 세 계정은 모의 계정입니다. 수동 모드도 입력자를 신뢰하며 외부 발신자를 인증하지 않습니다. 실제 자료나 계정 정보는 사용하지 마세요.
Windows에서 Node.js 24.22.3으로 자동 테스트와 수동 인계 테스트를 각각 7개 통과했습니다. 수동 테스트는 예시 피드백을 한글로 변경해 확인했습니다.
서버 종료를 테스트하며 같은 프로세스가 키를 보유합니다. PC 전원 종료, 외부 AI 호출, Google 전송, 자동 전환 및 실제 구독 사용량은 검증하지 않았습니다. 외부에 서버를 공개하지 마세요.
다음 통합 단계는 승인된 샘플 1건의 Drive 왕복, 계정별 신원 확인과 실행 권한 검증, 재부팅 후 자격 증명 복구, 단일 실행권을 이용한 자동 인계입니다.

## 저장소 관리
API 키와 인증 정보는 소스에 넣지 마세요. `.env`, `secrets/`, `exchange-*/`, SQLite 파일 등은 Git에서 제외됩니다. 커밋 전 `git diff --cached`로 전송할 내용을 확인하세요. AgentPeerChat의 MIT 고지와 LICENSE를 유지하세요.
