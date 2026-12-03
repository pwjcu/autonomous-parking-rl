# 2D 자동 주차 강화학습 시뮬레이터 (Autonomous Parking RL)

강화학습(DQN) 학교 프로젝트 발표 및 웹 라이브 시연용 2D 자동 주차 시뮬레이터입니다.

## 현재 진행 상태 (1주차 완료)
- **2D 주차장 물리 엔진 (`src/env.js`)**: Bicycle 모델 기반 전진/후진/조향, 빠른 제동 전환, SAT 회전 사각형 충돌 판정
- **8방향 레이저 센서 & MDP 인터페이스**: 12차원 정규화 `State`, 6개 이산 `Action`, 실시간 `Reward Shaping` 분해
- **정밀 주차 판정 & 가이드**: 목표 주차칸 중앙 정렬(`±11×14px`) + 각도 정렬(`±8°`) 시각화 및 여유로운 주행 제한(`900 step`)
- **발표 자료 (`docs/week1-proposal.md`)**: 1주차 중간점검 슬라이드 초안(6장), 시연 대본, 교수님 예상 질문/답변 정리

## 로컬 실행 방법
1. 별도 서버나 설치 없이 `index.html` 파일을 크롬/엣지 브라우저로 바로 열면 실행됩니다.
2. Node.js 공용 환경 모듈 검증:
   ```bash
   node scripts/verify-env.js
   ```

## GitHub 업로드 & GitHub Pages 웹 배포 방법
1. GitHub에서 새 빈 저장소(예: `autonomous-parking-rl`, **README 체크 해제**)를 생성합니다.
2. 이 프로젝트 폴더에서 터미널을 열고 아래 명령어를 실행합니다 (`<내아이디>` 부분만 본인 GitHub 아이디로 변경):
   ```bash
   git remote add origin https://github.com/<내아이디>/autonomous-parking-rl.git
   git push -u origin main
   ```
3. GitHub 저장소 페이지 → **Settings** → 왼쪽 메뉴 **Pages** → **Build and deployment / Branch**에서 `main` / `/ (root)` 선택 후 **Save** 클릭.
4. 약 1~2분 뒤 `https://<내아이디>.github.io/autonomous-parking-rl/` 주소로 어디서나 시연할 수 있습니다.

## 다음 단계 (2~3주차 예정)
- **2주차**: `src/dqn.js` 경량 DQN 구현 + `scripts/train.js` 고속 학습 + `models/ep_100.json`, `ep_500.json`, `ep_2000.json` 저장
- **3주차**: 단계별 AI 비교 시연 UI + 학습 곡선 그래프 추가 + 최종 10분 발표 준비
