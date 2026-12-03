// Node.js 환경에서도 src/env.js 가 독립적으로 동작하는지 검증하는 스크립트
// (2단계 터미널 고속 학습의 기반 테스트)
const { ParkingEnv, ACTIONS } = require('../src/env.js');

const env = new ParkingEnv({ randomizeStart: true });
const initialState = env.reset();

if (initialState.length !== 12) {
  throw new Error(`Expected 12-dim state, got ${initialState.length}`);
}

let episodes = 0;
let totalSteps = 0;
for (let i = 0; i < 500; i++) {
  const action = Math.floor(Math.random() * ACTIONS.length);
  const res = env.step(action);
  totalSteps++;
  if (res.done) {
    episodes++;
    env.reset();
  }
}

console.log(
  `[OK] ParkingEnv 검증 통과 | State=${env.getStateSize()}차원 | Actions=${env.getActionSize()}개 | 테스트 스텝=${totalSteps}, 완료 에피소드=${episodes}`
);
