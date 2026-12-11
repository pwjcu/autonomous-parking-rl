/**
 * 터미널 고속 학습 스크립트 (Node.js Headless Training)
 *
 * 실행: node scripts/train.js
 * 산출물:
 *  - models/ep_100.json, ep_500.json, ep_2000.json (기본 고정 직각주차 단계별 모델)
 *  - models/multi_generalist.json                  (교수님 피드백 5종 시나리오 통합 학습 모델)
 *  - models/training_history.json                  (실제 에피소드별 보상·성공률 및 시나리오별 평가표)
 *  - models/pretrained-models.js                   (웹 index.html에서 file:// 및 GitHub Pages 즉시 로딩용)
 */
const fs = require('fs');
const path = require('path');
const { ParkingEnv, SCENARIOS } = require('../src/env.js');
const { DQNAgent } = require('../src/dqn.js');

const FRAME_SKIP = 4;
const MODELS_DIR = path.join(__dirname, '..', 'models');
fs.mkdirSync(MODELS_DIR, { recursive: true });

function evaluateAgent(agent, scenarioId, episodes = 40, randomizeStart = false, randomPolicy = false) {
  const env = new ParkingEnv({ scenario: scenarioId, randomizeStart });
  let successes = 0;
  let collisions = 0;
  let timeouts = 0;
  let totalReward = 0;
  let totalSteps = 0;

  for (let ep = 0; ep < episodes; ep++) {
    let state = env.reset();
    let done = false;
    while (!done) {
      const action = randomPolicy
        ? Math.floor(Math.random() * env.getActionSize())
        : agent.selectAction(state, true).action;
      const res = env.stepRL(action, FRAME_SKIP);
      state = res.state;
      done = res.done;
    }
    if (env.status === 'success') successes++;
    else if (env.status === 'collision') collisions++;
    else timeouts++;
    totalReward += env.totalReward;
    totalSteps += env.steps;
  }

  return {
    scenario: scenarioId,
    episodes,
    successRate: Number(((successes / episodes) * 100).toFixed(1)),
    collisionRate: Number(((collisions / episodes) * 100).toFixed(1)),
    timeoutRate: Number(((timeouts / episodes) * 100).toFixed(1)),
    avgReward: Number((totalReward / episodes).toFixed(1)),
    avgSteps: Math.round(totalSteps / episodes),
  };
}

function trainRun({
  label,
  scenarios,
  totalEpisodes,
  checkpoints = [],
  randomizeStart = false,
  epsilonDecay = 0.997,
  lr = 0.0008,
  trainEvery = 2,
}) {
  const env = new ParkingEnv({ scenario: scenarios[0], randomizeStart });
  const agent = new DQNAgent({
    stateSize: env.getStateSize(),
    actionSize: env.getActionSize(),
    hidden: [64, 64],
    gamma: 0.97,
    lr,
    batchSize: 64,
    tau: 0.008,
    epsilonStart: 1.0,
    epsilonMin: 0.05,
    epsilonDecay,
    bufferSize: 60000,
  });

  const history = [];
  const savedCheckpoints = {};
  const recentSuccess = [];
  const recentRewards = [];
  let globalStep = 0;
  const startTime = Date.now();

  for (let ep = 1; ep <= totalEpisodes; ep++) {
    const sc = scenarios[(ep - 1) % scenarios.length];
    env.scenario = sc;
    let state = env.reset();
    let done = false;

    while (!done) {
      const { action } = agent.selectAction(state, false);
      const res = env.stepRL(action, FRAME_SKIP);
      agent.remember(state, action, res.reward, res.state, res.done);
      state = res.state;
      done = res.done;
      globalStep += 1;

      if (globalStep % trainEvery === 0 && agent.replay.size >= 512) {
        agent.trainStep();
      }
    }

    agent.decayEpsilon();

    const isSuccess = env.status === 'success' ? 1 : 0;
    recentSuccess.push(isSuccess);
    recentRewards.push(env.totalReward);
    if (recentSuccess.length > 50) recentSuccess.shift();
    if (recentRewards.length > 50) recentRewards.shift();

    const winRate50 = (recentSuccess.reduce((a, b) => a + b, 0) / recentSuccess.length) * 100;
    const avgRew50 = recentRewards.reduce((a, b) => a + b, 0) / recentRewards.length;

    if (ep % 20 === 0 || ep === 1 || checkpoints.includes(ep)) {
      history.push({
        episode: ep,
        avgReward50: Number(avgRew50.toFixed(1)),
        successRate50: Number(winRate50.toFixed(1)),
        epsilon: Number(agent.epsilon.toFixed(3)),
        loss: Number(agent.lastLoss.toFixed(2)),
      });
    }

    if (checkpoints.includes(ep)) {
      savedCheckpoints[ep] = agent.exportModel({
        label: `${label} (Ep ${ep})`,
        episode: ep,
        scenarios,
        frameSkip: FRAME_SKIP,
        successRate50: Number(winRate50.toFixed(1)),
        avgReward50: Number(avgRew50.toFixed(1)),
      });
    }

    if (ep % 200 === 0 || ep === totalEpisodes) {
      const sec = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(
        `[${label}] Ep ${String(ep).padStart(4)}/${totalEpisodes} | 최근50 성공률=${winRate50.toFixed(1).padStart(5)}% | 평균보상=${avgRew50.toFixed(1).padStart(6)} | ε=${agent.epsilon.toFixed(3)} | ${sec}s`
      );
    }
  }

  return { agent, history, savedCheckpoints };
}

console.log('=== 1단계: 기본 고정 직각주차 DQN 학습 (2,000 에피소드) ===');
const fixedRun = trainRun({
  label: 'fixed',
  scenarios: ['fixed'],
  totalEpisodes: 2000,
  checkpoints: [100, 500, 2000],
  randomizeStart: true,
  epsilonDecay: 0.9978,
  lr: 0.0007,
  trainEvery: 2,
});

console.log('\n=== 2단계: 교수님 피드백 5종 시나리오 통합 DQN 학습 (3,000 에피소드) ===');
const allScenarios = Object.keys(SCENARIOS);
const multiRun = trainRun({
  label: 'multi',
  scenarios: allScenarios,
  totalEpisodes: 3000,
  checkpoints: [500, 1500, 3000],
  randomizeStart: true,
  epsilonDecay: 0.9985,
  lr: 0.0006,
  trainEvery: 2,
});

// 체크포인트 JSON 저장
fs.writeFileSync(path.join(MODELS_DIR, 'ep_100.json'), JSON.stringify(fixedRun.savedCheckpoints[100]));
fs.writeFileSync(path.join(MODELS_DIR, 'ep_500.json'), JSON.stringify(fixedRun.savedCheckpoints[500]));
fs.writeFileSync(path.join(MODELS_DIR, 'ep_2000.json'), JSON.stringify(fixedRun.savedCheckpoints[2000]));
fs.writeFileSync(path.join(MODELS_DIR, 'multi_generalist.json'), JSON.stringify(multiRun.savedCheckpoints[3000]));

// 시나리오별 정량 평가 (랜덤 vs 고정학습 100/500/2000 vs 통합학습)
console.log('\n=== 3단계: 시나리오별 공정 평가 (각 40회, greedy=true) ===');
const ep100Agent = new DQNAgent();
ep100Agent.importModel(fixedRun.savedCheckpoints[100]);
const ep500Agent = new DQNAgent();
ep500Agent.importModel(fixedRun.savedCheckpoints[500]);

const evaluation = {
  fixedProgression: {
    random: evaluateAgent(null, 'fixed', 40, true, true),
    ep100: evaluateAgent(ep100Agent, 'fixed', 40, true, false),
    ep500: evaluateAgent(ep500Agent, 'fixed', 40, true, false),
    ep2000: evaluateAgent(fixedRun.agent, 'fixed', 40, true, false),
  },
  byScenario: {},
};

for (const sc of allScenarios) {
  const rRand = evaluateAgent(null, sc, 40, true, true);
  const rFixed = evaluateAgent(fixedRun.agent, sc, 40, true, false);
  const rMulti = evaluateAgent(multiRun.agent, sc, 40, true, false);
  evaluation.byScenario[sc] = { random: rRand, fixedOnlyDqn: rFixed, multiDqn: rMulti };
  console.log(
    `  ${sc.padEnd(14)} | 랜덤=${String(rRand.successRate).padStart(5)}% (${String(rRand.avgReward).padStart(6)}) | 고정DQN=${String(rFixed.successRate).padStart(5)}% (${String(rFixed.avgReward).padStart(6)}) | 통합DQN=${String(rMulti.successRate).padStart(5)}% (${String(rMulti.avgReward).padStart(6)})`
  );
}

const historyPayload = {
  generatedAt: new Date().toISOString(),
  frameSkip: FRAME_SKIP,
  fixedHistory: fixedRun.history,
  multiHistory: multiRun.history,
  evaluation,
};
fs.writeFileSync(path.join(MODELS_DIR, 'training_history.json'), JSON.stringify(historyPayload, null, 2));

// 브라우저 file:// 및 GitHub Pages 즉시 로딩용 번들 생성
const bundlePayload = {
  ep_100: fixedRun.savedCheckpoints[100],
  ep_500: fixedRun.savedCheckpoints[500],
  ep_2000: fixedRun.savedCheckpoints[2000],
  multi: multiRun.savedCheckpoints[3000],
  history: historyPayload,
};
fs.writeFileSync(
  path.join(MODELS_DIR, 'pretrained-models.js'),
  `window.PRETRAINED_PARKING_MODELS = ${JSON.stringify(bundlePayload)};\n`
);

console.log('\n[DONE] 모델 및 학습 기록 저장 완료 -> models/');
