// Node.js 환경에서 5종 주차 시나리오 동작 검증 스크립트
const { ParkingEnv, ACTIONS, SCENARIOS } = require('../src/env.js');

for (const key of Object.keys(SCENARIOS)) {
  const env = new ParkingEnv({ scenario: key, randomizeStart: true });
  const s0 = env.reset();
  if (s0.length !== 12) {
    throw new Error(`[${key}] Expected 12-dim state, got ${s0.length}`);
  }
  if (s0.some((v) => Number.isNaN(v))) {
    throw new Error(`[${key}] NaN detected in initial state`);
  }
  let doneCount = 0;
  for (let i = 0; i < 120; i++) {
    const a = Math.floor(Math.random() * ACTIONS.length);
    const res = env.stepRL(a, 4);
    if (res.done) {
      doneCount++;
      env.reset();
    }
  }
  console.log(
    `[OK] ${key.padEnd(14)} | 목표칸=${env.targetBays.length}개 | 장애물=${env.obstacles.length}대 | 테스트 종료=${doneCount}회`
  );
}
