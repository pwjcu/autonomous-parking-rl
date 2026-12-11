# 2D 자동 주차 강화학습 시뮬레이터 (Autonomous Parking RL)

강화학습(DQN) 학교 프로젝트 1~2주차 구현 및 웹 라이브 시연용 2D 자동 주차 시뮬레이터입니다.
- **웹 시연 주소**: https://pwjcu.github.io/autonomous-parking-rl/

## 진행 상태 (1주차 + 2주차 완료)
### 1주차: 2D 환경 및 MDP 기반 구축
- 2D 주차장 물리 엔진(`src/env.js`): Bicycle 모델, SAT 회전 사각형 충돌 판정, 8방향 레이저 센서
- 12차원 정규화 State, 6개 이산 Action, Reward Shaping 실시간 대시보드

### 2주차: 교수님 피드백 반영 & DQN 적용
- **5종 주차 시나리오 확장**:
  1. `고정 직각주차` (1주차 기준선)
  2. `랜덤 빈칸 직각주차` (매 에피소드 빈 목표칸 랜덤 변경)
  3. `2칸 연속 빈 공간` (인접 2칸 개방 여유 공간 변수)
  4. `이중주차 장애물` (통로 주황색 이중주차 차량 회피)
  5. `평행주차` (도로 가장자리 수평 정렬 주차)
- **차량 기준(Ego-centric) 상태 개선**: 12차원 입력 구조를 유지하면서 다양한 주차 위치·방향에 일반화
- **경량 DQN 구현 (`src/dqn.js`)**: `12 → 64 → 64 → 6` MLP + Experience Replay + Target Network + Double DQN + Adam
- **터미널 고속 학습 (`scripts/train.js`)**:
  - 고정 직각주차 2,000회(`models/ep_100.json`, `ep_500.json`, `ep_2000.json`)
  - 5종 시나리오 통합 3,000회(`models/multi_generalist.json`)
- **웹 UI 업그레이드**: 시나리오 전환, DQN 단계별 모델 시연, 실시간 6개 행동별 Q값 막대, 학습 곡선 그래프, 브라우저 실시간 학습 및 배속 지원

## 실행 및 재학습 방법
1. **웹 시연**: `index.html`을 브라우저로 바로 열거나 GitHub Pages 주소 접속
2. **환경 5종 검증**:
   ```bash
   node scripts/verify-env.js
   ```
3. **터미널 고속 재학습**:
   ```bash
   node scripts/train.js
   ```
