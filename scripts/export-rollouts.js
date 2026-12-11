/**
 * 실제 학습된 DQN 모델들의 주행 궤적(Trajectory)을 시뮬레이션해서 JSON으로 내보내는 스크립트
 * (2주차 PPT용 고화질 비교 이미지 생성에 사용)
 */
const fs = require('fs');
const path = require('path');
const { ParkingEnv, SCENARIOS } = require('../src/env.js');
const { DQNAgent } = require('../src/dqn.js');

const MODELS_DIR = path.join(__dirname, '..', 'models');
const OUT_PATH = path.join(MODELS_DIR, 'rollouts.json');
const FRAME_SKIP = 4;

function loadAgent(filename) {
  const raw = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, filename), 'utf8'));
  const agent = new DQNAgent({ stateSize: 12, actionSize: 6 });
  agent.importModel(raw);
  return agent;
}

function runSingleRollout(agent, scenarioId, { randomPolicy = false, maxAttempts = 12, wantSuccess = false, randomizeStart = false } = {}) {
  let fallback = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const env = new ParkingEnv({ scenario: scenarioId, randomizeStart: randomizeStart || attempt > 0 });
    let state = env.reset();
    let done = false;
    const points = [{ x: env.car.x, y: env.car.y, angle: env.car.angle }];

    while (!done) {
      const action = randomPolicy
        ? Math.floor(Math.random() * env.getActionSize())
        : agent.selectAction(state, true).action;
      const res = env.stepRL(action, FRAME_SKIP);
      points.push({ x: env.car.x, y: env.car.y, angle: env.car.angle });
      state = res.state;
      done = res.done;
    }

    const record = {
      scenario: scenarioId,
      status: env.status,
      steps: env.steps,
      totalReward: Number(env.totalReward.toFixed(1)),
      width: env.width,
      height: env.height,
      wallMargin: env.wallMargin,
      bays: env.bays,
      obstacles: env.obstacles,
      carSpec: env.carSpec,
      finalCar: env.car,
      sensors: env.sensors,
      points,
    };

    fallback = record;
    if (!wantSuccess || env.status === 'success') {
      return record;
    }
  }
  return fallback;
}

const ep100 = loadAgent('ep_100.json');
const ep500 = loadAgent('ep_500.json');
const ep2000 = loadAgent('ep_2000.json');
const multi = loadAgent('multi_generalist.json');

const rollouts = {
  progression: {
    random: runSingleRollout(null, 'fixed', { randomPolicy: true, maxAttempts: 1 }),
    ep100: runSingleRollout(ep100, 'fixed', { maxAttempts: 1 }),
    ep500: runSingleRollout(ep500, 'fixed', { maxAttempts: 5, wantSuccess: true }),
    ep2000: runSingleRollout(ep2000, 'fixed', { maxAttempts: 5, wantSuccess: true }),
  },
  scenarios: {},
};

for (const sc of Object.keys(SCENARIOS)) {
  rollouts.scenarios[sc] = runSingleRollout(multi, sc, { maxAttempts: 15, wantSuccess: true });
}

fs.writeFileSync(OUT_PATH, JSON.stringify(rollouts, null, 2));
console.log('[OK] Rollouts saved ->', OUT_PATH);
for (const [k, v] of Object.entries(rollouts.progression)) {
  console.log(`  progression.${k.padEnd(8)} => ${v.status} (${v.steps} steps, R=${v.totalReward})`);
}
for (const [k, v] of Object.entries(rollouts.scenarios)) {
  console.log(`  scenario.${k.padEnd(13)} => ${v.status} (${v.steps} steps, R=${v.totalReward})`);
}
