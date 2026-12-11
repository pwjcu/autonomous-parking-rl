(function () {
  'use strict';

  const { ParkingEnv, ACTIONS, SCENARIOS, SENSOR_LABELS, parkingAngleError } =
    window.ParkingEnvModule;
  const { DQNAgent } = window.ParkingDQNModule;
  const PRETRAINED = window.PRETRAINED_PARKING_MODELS || null;

  const FRAME_SKIP = (PRETRAINED && PRETRAINED.history && PRETRAINED.history.frameSkip) || 4;

  const canvas = document.getElementById('simCanvas');
  const ctx = canvas.getContext('2d');
  const chartCanvas = document.getElementById('chartCanvas');
  const chartCtx = chartCanvas.getContext('2d');

  // UI 요소
  const scenarioPill = document.getElementById('scenarioPill');
  const scenarioDesc = document.getElementById('scenarioDesc');
  const statusPill = document.getElementById('statusPill');
  const resultOverlay = document.getElementById('resultOverlay');
  const overlayTitle = document.getElementById('overlayTitle');
  const overlayDesc = document.getElementById('overlayDesc');
  const overlayResetBtn = document.getElementById('overlayResetBtn');

  const btnReset = document.getElementById('btnReset');
  const toggleSensors = document.getElementById('toggleSensors');
  const toggleTrail = document.getElementById('toggleTrail');
  const toggleRandomStart = document.getElementById('toggleRandomStart');

  const modeManualBtn = document.getElementById('modeManual');
  const modeRandomBtn = document.getElementById('modeRandom');
  const modeDqnBtn = document.getElementById('modeDqn');
  const modeTrainBtn = document.getElementById('modeTrain');
  const modeHint = document.getElementById('modeHint');

  const dqnModelPanel = document.getElementById('dqnModelPanel');
  const speedPanel = document.getElementById('speedPanel');
  const liveStats = document.getElementById('liveStats');
  const statEpisode = document.getElementById('statEpisode');
  const statEpsilon = document.getElementById('statEpsilon');
  const statWinRate = document.getElementById('statWinRate');

  const qBarsEl = document.getElementById('qBars');
  const metricStep = document.getElementById('metricStep');
  const metricTotalReward = document.getElementById('metricTotalReward');
  const metricAction = document.getElementById('metricAction');
  const metricDist = document.getElementById('metricDist');
  const checkPos = document.getElementById('checkPos');
  const checkAngle = document.getElementById('checkAngle');

  const rewDist = document.getElementById('rewDist');
  const rewAlign = document.getElementById('rewAlign');
  const rewStep = document.getElementById('rewStep');
  const rewTerm = document.getElementById('rewTerm');

  const sensorBarsEl = document.getElementById('sensorBars');
  const stDx = document.getElementById('stDx');
  const stDy = document.getElementById('stDy');
  const stAngle = document.getElementById('stAngle');
  const stSpeed = document.getElementById('stSpeed');

  const chartTabFixed = document.getElementById('chartTabFixed');
  const chartTabMulti = document.getElementById('chartTabMulti');
  const chartTabLive = document.getElementById('chartTabLive');

  // 환경 & 에이전트 상태
  const env = new ParkingEnv({ scenario: 'fixed', randomizeStart: false });
  let mode = 'manual'; // 'manual' | 'random' | 'dqn' | 'train'
  let activeModelKey = 'ep_2000';
  let simSpeed = 1;
  let chartSource = 'fixed'; // 'fixed' | 'multi' | 'live'

  const evalAgent = new DQNAgent({ stateSize: 12, actionSize: 6 });
  let liveAgent = createLiveAgent();
  let liveEpisode = 0;
  let liveRecentWin = [];
  let liveRecentRew = [];
  let liveHistory = [];
  let liveGlobalStep = 0;

  // 프레임 스킵 동기화 (부드러운 60fps 주행 + 학습과 동일한 4프레임 의사결정)
  let actionHoldTicks = 0;
  let heldAction = 0;
  let heldStartState = null;
  let heldAccReward = 0;
  let latestQValues = [0, 0, 0, 0, 0, 0];
  let autoResetDelay = 0;

  function createLiveAgent() {
    return new DQNAgent({
      stateSize: 12,
      actionSize: 6,
      hidden: [64, 64],
      gamma: 0.97,
      lr: 0.0008,
      batchSize: 64,
      tau: 0.008,
      epsilonStart: 1.0,
      epsilonMin: 0.05,
      epsilonDecay: 0.992,
      bufferSize: 25000,
    });
  }

  function loadCheckpoint(key) {
    activeModelKey = key;
    document.querySelectorAll('.ckpt-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.model === key);
    });
    if (PRETRAINED && PRETRAINED[key]) {
      evalAgent.importModel(PRETRAINED[key]);
      const meta = PRETRAINED[key].meta || {};
      modeHint.textContent =
        key === 'multi'
          ? `5종 시나리오 통합 DQN 모델(3,000회 학습) 실행 중 — 어떤 시나리오에서도 주차를 시도합니다.`
          : `고정 직각주차 ${meta.episode || ''}회 학습 모델 실행 중 (최근 50판 성공률 ${meta.successRate50 ?? '-'}%).`;
    } else {
      modeHint.textContent = '사전 학습 모델이 아직 없습니다. 터미널에서 node scripts/train.js를 실행하세요.';
    }
    resetSimulation();
  }

  // 센서 막대 DOM 생성
  const sensorDom = SENSOR_LABELS.map((label) => {
    const row = document.createElement('div');
    row.className = 'sensor-item';
    row.innerHTML = `
      <span class="s-label">${label}</span>
      <div class="sensor-track"><div class="sensor-fill"></div></div>
      <span class="s-val">1.00</span>
    `;
    sensorBarsEl.appendChild(row);
    return {
      fill: row.querySelector('.sensor-fill'),
      val: row.querySelector('.s-val'),
    };
  });

  // 6개 행동별 Q값 막대 DOM 생성
  const qDom = ACTIONS.map((act) => {
    const row = document.createElement('div');
    row.className = 'q-row';
    row.innerHTML = `
      <span class="q-name">${act.id}. ${act.short}</span>
      <div class="q-track"><div class="q-fill"></div></div>
      <span class="q-val">0.0</span>
    `;
    qBarsEl.appendChild(row);
    return {
      row,
      fill: row.querySelector('.q-fill'),
      val: row.querySelector('.q-val'),
    };
  });

  // 키보드 입력
  const keys = new Set();
  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.key === 'r' || e.key === 'R') {
      resetSimulation();
      return;
    }
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  function resetSimulation() {
    env.randomizeStart = toggleRandomStart.checked;
    env.reset();
    actionHoldTicks = 0;
    heldStartState = null;
    heldAccReward = 0;
    autoResetDelay = 0;
    resultOverlay.hidden = true;
    updateQPreview();
    updateUI();
  }

  function updateQPreview() {
    const state = env.getState();
    if (mode === 'train') {
      latestQValues = liveAgent.getQValues(state);
    } else if (PRETRAINED && PRETRAINED[activeModelKey]) {
      latestQValues = evalAgent.getQValues(state);
    }
  }

  // 시나리오 전환 버튼
  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scId = btn.dataset.scenario;
      document.querySelectorAll('.chip-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      env.scenario = scId;
      const meta = SCENARIOS[scId];
      scenarioPill.textContent = meta.short;
      scenarioDesc.textContent = meta.desc;

      // 고정 외 시나리오 선택 시 DQN 시연 모드라면 자동으로 통합 모델 안내
      if (mode === 'dqn' && scId !== 'fixed' && activeModelKey === 'ep_2000' && PRETRAINED && PRETRAINED.multi) {
        loadCheckpoint('multi');
      } else {
        resetSimulation();
      }
    });
  });

  // 모드 전환
  function setMode(nextMode) {
    mode = nextMode;
    [modeManualBtn, modeRandomBtn, modeDqnBtn, modeTrainBtn].forEach((b) =>
      b.classList.remove('active')
    );

    dqnModelPanel.hidden = mode !== 'dqn';
    speedPanel.hidden = mode === 'manual';
    liveStats.hidden = mode !== 'train';

    if (mode === 'manual') {
      modeManualBtn.classList.add('active');
      simSpeed = 1;
      modeHint.textContent =
        '키보드로 직접 주차해 보면서 8방향 센서(State 12개)와 Reward 변화를 확인하세요.';
    } else if (mode === 'random') {
      modeRandomBtn.classList.add('active');
      modeHint.textContent =
        '1주차 기준선(ε=1.0 무작위 탐험): 학습 없이 무작위로 주행하며 충돌 패널티를 확인합니다.';
    } else if (mode === 'dqn') {
      modeDqnBtn.classList.add('active');
      loadCheckpoint(activeModelKey);
      return;
    } else if (mode === 'train') {
      modeTrainBtn.classList.add('active');
      liveAgent = createLiveAgent();
      liveEpisode = 0;
      liveRecentWin = [];
      liveRecentRew = [];
      liveHistory = [];
      liveGlobalStep = 0;
      setChartSource('live');
      modeHint.textContent =
        '브라우저에서 실시간으로 DQN을 학습합니다. 배속(15x)을 켜면 빠르게 성장하는 모습을 볼 수 있습니다.';
    }
    resetSimulation();
  }

  modeManualBtn.addEventListener('click', () => setMode('manual'));
  modeRandomBtn.addEventListener('click', () => setMode('random'));
  modeDqnBtn.addEventListener('click', () => setMode('dqn'));
  modeTrainBtn.addEventListener('click', () => setMode('train'));

  document.querySelectorAll('.ckpt-btn').forEach((btn) => {
    btn.addEventListener('click', () => loadCheckpoint(btn.dataset.model));
  });

  document.querySelectorAll('.spd-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      simSpeed = Number(btn.dataset.speed);
      document.querySelectorAll('.spd-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  btnReset.addEventListener('click', resetSimulation);
  overlayResetBtn.addEventListener('click', resetSimulation);
  toggleRandomStart.addEventListener('change', resetSimulation);

  function setChartSource(src) {
    chartSource = src;
    chartTabFixed.classList.toggle('active', src === 'fixed');
    chartTabMulti.classList.toggle('active', src === 'multi');
    chartTabLive.classList.toggle('active', src === 'live');
    drawChart();
  }

  chartTabFixed.addEventListener('click', () => setChartSource('fixed'));
  chartTabMulti.addEventListener('click', () => setChartSource('multi'));
  chartTabLive.addEventListener('click', () => setChartSource('live'));

  function getManualInput() {
    const up = keys.has('ArrowUp') || keys.has('KeyW');
    const down = keys.has('ArrowDown') || keys.has('KeyS');
    const left = keys.has('ArrowLeft') || keys.has('KeyA');
    const right = keys.has('ArrowRight') || keys.has('KeyD');
    const steer = left && !right ? -1 : right && !left ? 1 : 0;

    if (up && left) return { action: 2, steer };
    if (up && right) return { action: 3, steer };
    if (down && left) return { action: 4, steer };
    if (down && right) return { action: 5, steer };
    if (up) return { action: 0, steer: 0 };
    if (down) return { action: 1, steer: 0 };
    return { action: -1, steer };
  }

  function formatSigned(val) {
    const sign = val > 0.0001 ? '+' : '';
    return `${sign}${val.toFixed(2)}`;
  }

  function sensorColor(norm) {
    if (norm < 0.25) return '#ef4444';
    if (norm < 0.55) return '#eab308';
    return '#22c55e';
  }

  function updateUI() {
    statusPill.className = 'status-pill';
    if (env.status === 'running') {
      const map = {
        manual: '직접 주행 중',
        random: '랜덤 탐험 (1주차)',
        dqn: `DQN 시연 (${activeModelKey === 'multi' ? '통합' : activeModelKey.replace('ep_', '') + '회'})`,
        train: `실시간 학습 Ep.${liveEpisode + 1}`,
      };
      statusPill.textContent = map[mode];
    } else if (env.status === 'success') {
      statusPill.textContent = '주차 성공 (+200)';
      statusPill.classList.add('success');
    } else if (env.status === 'collision') {
      statusPill.textContent = '충돌 (-100)';
      statusPill.classList.add('collision');
    } else if (env.status === 'timeout') {
      statusPill.textContent = '시간 초과 (-50)';
      statusPill.classList.add('timeout');
    }

    if (env.done && mode === 'manual') {
      resultOverlay.hidden = false;
      if (env.status === 'success') {
        overlayTitle.textContent = '주차 성공!';
        overlayTitle.style.color = '#22c55e';
        overlayDesc.textContent = `${env.steps} 스텝 만에 깔끔하게 주차했습니다. 총 보상: ${env.totalReward.toFixed(1)}`;
      } else if (env.status === 'collision') {
        overlayTitle.textContent = '충돌 발생';
        overlayTitle.style.color = '#ef4444';
        overlayDesc.textContent = `벽 또는 주차된 차량과 부딪혔습니다. 총 보상: ${env.totalReward.toFixed(1)}`;
      } else {
        overlayTitle.textContent = '시간 초과';
        overlayTitle.style.color = '#eab308';
        overlayDesc.textContent = `최대 ${env.maxSteps} 스텝 내에 주차하지 못했습니다.`;
      }
    }

    metricStep.textContent = `${env.steps} / ${env.maxSteps}`;
    metricTotalReward.textContent = env.totalReward.toFixed(1);
    metricTotalReward.className = env.totalReward >= 0 ? 'pos' : 'neg';
    metricAction.textContent = env.lastAction >= 0 ? ACTIONS[env.lastAction].name : '정지/감속';

    const diag = env.getParkingDiagnostics();
    const dist = Math.hypot(diag.bay.cx - env.car.x, diag.bay.cy - env.car.y);
    metricDist.textContent = `${Math.round(dist)} px`;

    checkPos.className = `check-chip${diag.posOk ? ' ok' : ''}`;
    checkPos.textContent = diag.posOk ? '위치 정렬 OK' : '위치 정렬 (중앙)';
    checkAngle.className = `check-chip${diag.angleOk ? ' ok' : ''}`;
    checkAngle.textContent = diag.angleOk
      ? `각도 정렬 OK (${Math.round(diag.angleErrDeg)}°)`
      : `각도 정렬 (±8° / ${Math.round(diag.angleErrDeg)}°)`;

    const rb = env.lastRewardBreakdown;
    rewDist.textContent = formatSigned(rb.distance);
    rewDist.className = rb.distance >= 0 ? 'pos' : 'neg';
    rewAlign.textContent = formatSigned(rb.alignment);
    rewAlign.className = rb.alignment > 0 ? 'pos' : rb.alignment < 0 ? 'neg' : '';
    rewStep.textContent = formatSigned(rb.stepPenalty);
    rewTerm.textContent = formatSigned(rb.terminal);
    rewTerm.className = rb.terminal > 0 ? 'pos' : rb.terminal < 0 ? 'neg' : '';

    // 6개 행동별 Q값 막대 갱신
    let minQ = Math.min(...latestQValues);
    let maxQ = Math.max(...latestQValues);
    const span = Math.max(1e-3, maxQ - minQ);
    let bestIdx = 0;
    for (let i = 1; i < latestQValues.length; i++) {
      if (latestQValues[i] > latestQValues[bestIdx]) bestIdx = i;
    }
    for (let i = 0; i < 6; i++) {
      const q = latestQValues[i];
      const pct = maxQ === minQ ? 50 : Math.round(((q - minQ) / span) * 85 + 15);
      qDom[i].row.classList.toggle('best', i === bestIdx);
      qDom[i].fill.style.width = `${pct}%`;
      qDom[i].val.textContent = q.toFixed(1);
    }

    // State 12차원 표시
    const state = env.getState();
    for (let i = 0; i < 8; i++) {
      const v = state[i];
      sensorDom[i].fill.style.width = `${Math.round(v * 100)}%`;
      sensorDom[i].fill.style.background = sensorColor(v);
      sensorDom[i].val.textContent = v.toFixed(2);
    }
    stDx.textContent = state[8].toFixed(2);
    stDy.textContent = state[9].toFixed(2);
    const deg = Math.round((parkingAngleError(env.car.angle, diag.bay.targetAngle) * 180) / Math.PI);
    stAngle.textContent = `${deg}°`;
    stSpeed.textContent = state[11].toFixed(2);

    if (mode === 'train') {
      statEpisode.textContent = String(liveEpisode);
      statEpsilon.textContent = liveAgent.epsilon.toFixed(2);
      const wr =
        liveRecentWin.length > 0
          ? Math.round((liveRecentWin.reduce((a, b) => a + b, 0) / liveRecentWin.length) * 100)
          : 0;
      statWinRate.textContent = `${wr}%`;
    }
  }

  function drawCar(cx, cy, length, width, angle, bodyColor, isPlayer, steerAngle = 0, isDoubleParked = false) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    const wheelL = 13;
    const wheelW = 5;
    const frontX = length / 2 - 14;
    const rearX = -length / 2 + 14;
    const wheelY = width / 2 + 1;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(rearX - wheelL / 2, -wheelY - wheelW / 2, wheelL, wheelW);
    ctx.fillRect(rearX - wheelL / 2, wheelY - wheelW / 2, wheelL, wheelW);
    for (const wy of [-wheelY, wheelY]) {
      ctx.save();
      ctx.translate(frontX, wy);
      ctx.rotate(isPlayer ? steerAngle : 0);
      ctx.fillStyle = isPlayer ? '#020617' : '#0f172a';
      ctx.fillRect(-wheelL / 2, -wheelW / 2, wheelL, wheelW);
      ctx.restore();
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.roundRect(-length / 2 + 2, -width / 2 + 3, length, width, 8);
    ctx.fill();

    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = isPlayer ? '#e0f2fe' : isDoubleParked ? '#fed7aa' : '#1e293b';
    ctx.lineWidth = isPlayer || isDoubleParked ? 2 : 1.5;
    ctx.beginPath();
    ctx.roundRect(-length / 2, -width / 2, length, width, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(6, -width / 2 + 5, 16, width - 10, 3);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(-24, -width / 2 + 6, 12, width - 12, 3);
    ctx.fill();

    ctx.fillStyle = isPlayer ? '#fef08a' : '#cbd5e1';
    ctx.fillRect(length / 2 - 4, -width / 2 + 4, 4, 7);
    ctx.fillRect(length / 2 - 4, width / 2 - 11, 4, 7);

    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-length / 2, -width / 2 + 4, 3, 7);
    ctx.fillRect(-length / 2, width / 2 - 11, 3, 7);

    if (isPlayer) {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    if (isDoubleParked) {
      ctx.save();
      ctx.fillStyle = '#fed7aa';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('이중주차', cx, cy - 26);
      ctx.restore();
    }
  }

  function render() {
    ctx.fillStyle = '#1e2430';
    ctx.fillRect(0, 0, env.width, env.height);

    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.strokeRect(
      env.wallMargin,
      env.wallMargin,
      env.width - env.wallMargin * 2,
      env.height - env.wallMargin * 2
    );

    ctx.save();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
    ctx.lineWidth = 2;
    ctx.setLineDash([16, 14]);
    ctx.beginPath();
    ctx.moveTo(45, env.height / 2);
    ctx.lineTo(env.width - 45, env.height / 2);
    ctx.stroke();
    ctx.restore();

    for (const bay of env.bays) {
      if (bay.isTarget) {
        const isActive = bay === env.targetBay;
        ctx.fillStyle = isActive ? 'rgba(34, 197, 94, 0.18)' : 'rgba(34, 197, 94, 0.10)';
        ctx.fillRect(bay.x + 2, bay.y + 2, bay.w - 4, bay.h - 4);

        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = isActive ? 2.5 : 1.5;
        ctx.strokeRect(bay.x + 2, bay.y + 2, bay.w - 4, bay.h - 4);

        ctx.save();
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.78)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(bay.cx - bay.maxDx, bay.cy - bay.maxDy, bay.maxDx * 2, bay.maxDy * 2);
        ctx.restore();

        ctx.fillStyle = 'rgba(34, 197, 94, 0.45)';
        ctx.font = 'bold 24px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('P', bay.cx, bay.cy);
      } else {
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
        ctx.lineWidth = 2;
        ctx.strokeRect(bay.x, bay.y, bay.w, bay.h);
      }
    }

    if (toggleTrail.checked && env.trail.length > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(env.trail[0].x, env.trail[0].y);
      for (let i = 1; i < env.trail.length; i++) {
        ctx.lineTo(env.trail[i].x, env.trail[i].y);
      }
      ctx.stroke();
      ctx.restore();
    }

    for (const obs of env.obstacles) {
      drawCar(obs.cx, obs.cy, obs.length, obs.width, obs.angle, obs.color, false, 0, obs.isDoubleParked);
    }

    if (toggleSensors.checked) {
      for (const s of env.sensors) {
        const col = sensorColor(s.normalized);
        ctx.save();
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(env.car.x, env.car.y);
        ctx.lineTo(s.hitX, s.hitY);
        ctx.stroke();

        ctx.globalAlpha = 0.95;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(s.hitX, s.hitY, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    const carColor =
      env.status === 'collision'
        ? '#ef4444'
        : env.status === 'success'
        ? '#22c55e'
        : '#38bdf8';
    drawCar(
      env.car.x,
      env.car.y,
      env.carSpec.length,
      env.carSpec.width,
      env.car.angle,
      carColor,
      true,
      env.car.steer
    );
  }

  function drawChart() {
    const W = chartCanvas.width;
    const H = chartCanvas.height;
    chartCtx.clearRect(0, 0, W, H);
    chartCtx.fillStyle = '#111827';
    chartCtx.fillRect(0, 0, W, H);

    let data = [];
    if (chartSource === 'fixed' && PRETRAINED && PRETRAINED.history) {
      data = PRETRAINED.history.fixedHistory || [];
    } else if (chartSource === 'multi' && PRETRAINED && PRETRAINED.history) {
      data = PRETRAINED.history.multiHistory || [];
    } else {
      data = liveHistory;
    }

    const padL = 46;
    const padR = 46;
    const padT = 22;
    const padB = 24;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    // 범례
    chartCtx.font = '11px sans-serif';
    chartCtx.fillStyle = '#22c55e';
    chartCtx.fillText('● 성공률 (%)', padL, 14);
    chartCtx.fillStyle = '#38bdf8';
    chartCtx.fillText('● 평균 보상', padL + 90, 14);

    if (data.length < 2) {
      chartCtx.fillStyle = '#64748b';
      chartCtx.textAlign = 'center';
      chartCtx.fillText(
        chartSource === 'live'
          ? '실시간 학습을 시작하면 에피소드별 보상과 성공률이 여기에 그려집니다.'
          : '학습 데이터가 없습니다.',
        W / 2,
        H / 2 + 6
      );
      chartCtx.textAlign = 'left';
      return;
    }

    // 격자
    chartCtx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    chartCtx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const y = padT + (plotH * g) / 4;
      chartCtx.beginPath();
      chartCtx.moveTo(padL, y);
      chartCtx.lineTo(W - padR, y);
      chartCtx.stroke();
    }

    const maxEp = data[data.length - 1].episode;
    const minRew = Math.min(-120, ...data.map((d) => d.avgReward50));
    const maxRew = Math.max(250, ...data.map((d) => d.avgReward50));

    // 평균 보상 곡선 (파랑)
    chartCtx.strokeStyle = '#38bdf8';
    chartCtx.lineWidth = 2;
    chartCtx.beginPath();
    data.forEach((d, idx) => {
      const x = padL + (d.episode / maxEp) * plotW;
      const y = padT + plotH - ((d.avgReward50 - minRew) / (maxRew - minRew)) * plotH;
      if (idx === 0) chartCtx.moveTo(x, y);
      else chartCtx.lineTo(x, y);
    });
    chartCtx.stroke();

    // 성공률 곡선 (초록, 0~100%)
    chartCtx.strokeStyle = '#22c55e';
    chartCtx.lineWidth = 2.2;
    chartCtx.beginPath();
    data.forEach((d, idx) => {
      const x = padL + (d.episode / maxEp) * plotW;
      const y = padT + plotH - (d.successRate50 / 100) * plotH;
      if (idx === 0) chartCtx.moveTo(x, y);
      else chartCtx.lineTo(x, y);
    });
    chartCtx.stroke();

    // 축 라벨
    chartCtx.fillStyle = '#94a3b8';
    chartCtx.font = '10px sans-serif';
    chartCtx.fillText(`${Math.round(maxRew)}`, 6, padT + 8);
    chartCtx.fillText(`${Math.round(minRew)}`, 6, padT + plotH);

    chartCtx.fillStyle = '#4ade80';
    chartCtx.fillText('100%', W - padR + 6, padT + 8);
    chartCtx.fillText('0%', W - padR + 6, padT + plotH);

    chartCtx.fillStyle = '#94a3b8';
    chartCtx.textAlign = 'center';
    chartCtx.fillText(`Episode 1 ~ ${maxEp}`, padL + plotW / 2, H - 6);
    chartCtx.textAlign = 'left';
  }

  function stepOneTick() {
    if (env.done) {
      if (mode === 'manual') return;
      autoResetDelay += 1;
      const waitLimit = simSpeed > 1 ? 4 : 30;
      if (autoResetDelay >= waitLimit) {
        autoResetDelay = 0;
        resetSimulation();
      }
      return;
    }

    if (mode === 'manual') {
      const input = getManualInput();
      if (input.action === -1 && Math.abs(env.car.speed) <= 0.02) {
        env.car.steer = input.steer * env.carSpec.steerAngle;
      } else {
        env.step(input.action, input.steer);
        updateQPreview();
      }
      return;
    }

    if (mode === 'random') {
      if (actionHoldTicks <= 0) {
        heldAction = Math.floor(Math.random() * ACTIONS.length);
        actionHoldTicks = 8 + Math.floor(Math.random() * 10);
      }
      actionHoldTicks -= 1;
      env.step(heldAction);
      return;
    }

    if (mode === 'dqn') {
      if (actionHoldTicks <= 0) {
        const res = evalAgent.selectAction(env.getState(), true);
        heldAction = res.action;
        latestQValues = res.qValues;
        actionHoldTicks = FRAME_SKIP;
      }
      actionHoldTicks -= 1;
      env.step(heldAction);
      return;
    }

    if (mode === 'train') {
      if (actionHoldTicks <= 0) {
        heldStartState = env.getState();
        const sel = liveAgent.selectAction(heldStartState, false);
        heldAction = sel.action;
        latestQValues = sel.qValues;
        heldAccReward = 0;
        actionHoldTicks = FRAME_SKIP;
      }

      const stepRes = env.step(heldAction);
      heldAccReward += stepRes.reward;
      actionHoldTicks -= 1;

      if (actionHoldTicks <= 0 || stepRes.done) {
        liveAgent.remember(heldStartState, heldAction, heldAccReward, stepRes.state, stepRes.done);
        liveGlobalStep += 1;
        if (liveGlobalStep % 2 === 0 && liveAgent.replay.size >= 128) {
          liveAgent.trainStep();
        }
        actionHoldTicks = 0;

        if (stepRes.done) {
          liveEpisode += 1;
          liveAgent.decayEpsilon();
          liveRecentWin.push(env.status === 'success' ? 1 : 0);
          liveRecentRew.push(env.totalReward);
          if (liveRecentWin.length > 30) liveRecentWin.shift();
          if (liveRecentRew.length > 30) liveRecentRew.shift();

          const wr = (liveRecentWin.reduce((a, b) => a + b, 0) / liveRecentWin.length) * 100;
          const ar = liveRecentRew.reduce((a, b) => a + b, 0) / liveRecentRew.length;
          liveHistory.push({
            episode: liveEpisode,
            avgReward50: Number(ar.toFixed(1)),
            successRate50: Number(wr.toFixed(1)),
          });
          if (chartSource === 'live') drawChart();
        }
      }
    }
  }

  function loop() {
    const ticks = mode === 'manual' ? 1 : simSpeed;
    for (let i = 0; i < ticks; i++) {
      stepOneTick();
    }
    render();
    updateUI();
    requestAnimationFrame(loop);
  }

  // 초기 모델 로드 및 시작
  if (PRETRAINED && PRETRAINED.ep_2000) {
    evalAgent.importModel(PRETRAINED.ep_2000);
  }
  updateQPreview();
  updateUI();
  drawChart();
  requestAnimationFrame(loop);
})();
