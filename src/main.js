(function () {
  'use strict';

  const { ParkingEnv, ACTIONS, SENSOR_LABELS, parkingAngleError } = window.ParkingEnvModule;

  const canvas = document.getElementById('simCanvas');
  const ctx = canvas.getContext('2d');

  // UI 요소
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
  const modeHint = document.getElementById('modeHint');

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

  // 환경 초기화
  const env = new ParkingEnv({ randomizeStart: false });
  let mode = 'manual'; // 'manual' | 'random'
  let randomActionHold = 0;
  let currentRandomAction = 0;

  // 키보드 입력 상태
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

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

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

  function resetSimulation() {
    env.randomizeStart = toggleRandomStart.checked;
    env.reset();
    resultOverlay.hidden = true;
    updateUI();
  }

  btnReset.addEventListener('click', resetSimulation);
  overlayResetBtn.addEventListener('click', resetSimulation);
  toggleRandomStart.addEventListener('change', resetSimulation);

  modeManualBtn.addEventListener('click', () => {
    mode = 'manual';
    modeManualBtn.classList.add('active');
    modeRandomBtn.classList.remove('active');
    modeHint.textContent =
      '키보드로 직접 주차해 보면서 아래 State(12개)와 Reward 변화를 확인하세요.';
    resetSimulation();
  });

  modeRandomBtn.addEventListener('click', () => {
    mode = 'random';
    modeRandomBtn.classList.add('active');
    modeManualBtn.classList.remove('active');
    modeHint.textContent =
      '학습 전(ε=1.0) AI처럼 무작위 행동을 선택합니다. 충돌/초과 시 자동으로 리셋됩니다.';
    resetSimulation();
  });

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
    return { action: -1, steer }; // 가속 없이 관성 감속 + 조향 유지
  }

  function getRandomAction() {
    if (randomActionHold <= 0) {
      currentRandomAction = Math.floor(Math.random() * ACTIONS.length);
      randomActionHold = 10 + Math.floor(Math.random() * 14);
    }
    randomActionHold -= 1;
    return currentRandomAction;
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
    // 상태 배지
    statusPill.className = 'status-pill';
    if (env.status === 'running') {
      statusPill.textContent = mode === 'manual' ? '직접 주행 중' : '랜덤 탐험 중';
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

    // 결과 오버레이 (직접 운전 모드에서만 일시정지 카드 표시)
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

    // 핵심 지표
    metricStep.textContent = `${env.steps} / ${env.maxSteps}`;
    metricTotalReward.textContent = env.totalReward.toFixed(1);
    metricTotalReward.className = env.totalReward >= 0 ? 'pos' : 'neg';
    metricAction.textContent =
      env.lastAction >= 0 ? ACTIONS[env.lastAction].name : '정지/감속';
    const dist = Math.hypot(env.targetBay.cx - env.car.x, env.targetBay.cy - env.car.y);
    metricDist.textContent = `${Math.round(dist)} px`;

    // 주차 성공 조건 실시간 체크 표시
    const diag = env.getParkingDiagnostics();
    checkPos.className = `check-chip${diag.posOk ? ' ok' : ''}`;
    checkPos.textContent = diag.posOk ? '위치 정렬 OK' : '위치 정렬 (중앙)';
    checkAngle.className = `check-chip${diag.angleOk ? ' ok' : ''}`;
    checkAngle.textContent = diag.angleOk
      ? `각도 정렬 OK (${Math.round(diag.angleErrDeg)}°)`
      : `각도 정렬 (±8° / 현재 ${Math.round(diag.angleErrDeg)}°)`;

    // 보상 분해
    const rb = env.lastRewardBreakdown;
    rewDist.textContent = formatSigned(rb.distance);
    rewDist.className = rb.distance >= 0 ? 'pos' : 'neg';
    rewAlign.textContent = formatSigned(rb.alignment);
    rewAlign.className = rb.alignment > 0 ? 'pos' : '';
    rewStep.textContent = formatSigned(rb.stepPenalty);
    rewTerm.textContent = formatSigned(rb.terminal);
    rewTerm.className = rb.terminal > 0 ? 'pos' : rb.terminal < 0 ? 'neg' : '';

    // State 벡터 표시
    const state = env.getState();
    for (let i = 0; i < 8; i++) {
      const v = state[i];
      sensorDom[i].fill.style.width = `${Math.round(v * 100)}%`;
      sensorDom[i].fill.style.background = sensorColor(v);
      sensorDom[i].val.textContent = v.toFixed(2);
    }
    stDx.textContent = state[8].toFixed(2);
    stDy.textContent = state[9].toFixed(2);
    const deg = Math.round((parkingAngleError(env.car.angle) * 180) / Math.PI);
    stAngle.textContent = `${deg}°`;
    stSpeed.textContent = state[11].toFixed(2);
  }

  function drawCar(cx, cy, length, width, angle, bodyColor, isPlayer, steerAngle = 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // 앞바퀴/뒷바퀴 렌더링 (플레이어 차량은 조향각에 따라 앞바퀴 회전 시각화)
    const wheelL = 13;
    const wheelW = 5;
    const frontX = length / 2 - 14;
    const rearX = -length / 2 + 14;
    const wheelY = width / 2 + 1;

    ctx.fillStyle = '#0f172a';
    // 뒷바퀴
    ctx.fillRect(rearX - wheelL / 2, -wheelY - wheelW / 2, wheelL, wheelW);
    ctx.fillRect(rearX - wheelL / 2, wheelY - wheelW / 2, wheelL, wheelW);
    // 앞바퀴 (조향각 반영)
    for (const wy of [-wheelY, wheelY]) {
      ctx.save();
      ctx.translate(frontX, wy);
      ctx.rotate(isPlayer ? steerAngle : 0);
      ctx.fillStyle = isPlayer ? '#020617' : '#0f172a';
      ctx.fillRect(-wheelL / 2, -wheelW / 2, wheelL, wheelW);
      ctx.restore();
    }

    // 그림자
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.roundRect(-length / 2 + 2, -width / 2 + 3, length, width, 8);
    ctx.fill();

    // 차체
    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = isPlayer ? '#e0f2fe' : '#1e293b';
    ctx.lineWidth = isPlayer ? 2 : 1.5;
    ctx.beginPath();
    ctx.roundRect(-length / 2, -width / 2, length, width, 8);
    ctx.fill();
    ctx.stroke();

    // 앞유리 & 뒷유리
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(6, -width / 2 + 5, 16, width - 10, 3);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(-24, -width / 2 + 6, 12, width - 12, 3);
    ctx.fill();

    // 헤드라이트 (전방 표시)
    ctx.fillStyle = isPlayer ? '#fef08a' : '#cbd5e1';
    ctx.fillRect(length / 2 - 4, -width / 2 + 4, 4, 7);
    ctx.fillRect(length / 2 - 4, width / 2 - 11, 4, 7);

    // 브레이크등 (후방 표시)
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-length / 2, -width / 2 + 4, 3, 7);
    ctx.fillRect(-length / 2, width / 2 - 11, 3, 7);

    // 차량 중심점 (성공 판정 정렬 가이드)
    if (isPlayer) {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function render() {
    // 아스팔트 배경
    ctx.fillStyle = '#1e2430';
    ctx.fillRect(0, 0, env.width, env.height);

    // 외벽(연석)
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.strokeRect(
      env.wallMargin,
      env.wallMargin,
      env.width - env.wallMargin * 2,
      env.height - env.wallMargin * 2
    );

    // 주행 통로 중앙 점선
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
    ctx.lineWidth = 2;
    ctx.setLineDash([16, 14]);
    ctx.beginPath();
    ctx.moveTo(45, env.height / 2);
    ctx.lineTo(env.width - 45, env.height / 2);
    ctx.stroke();
    ctx.restore();

    // 주차 구획선 및 목표 구역 그리기
    for (const bay of env.bays) {
      if (bay.isTarget) {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.16)';
        ctx.fillRect(bay.x + 2, bay.y + 2, bay.w - 4, bay.h - 4);

        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(bay.x + 2, bay.y + 2, bay.w - 4, bay.h - 4);

        // 차량 중심이 들어가야 하는 정밀 주차 허용 구역(점선 박스) 시각화
        const sc = env.successCriteria;
        ctx.save();
        ctx.strokeStyle = 'rgba(74, 222, 128, 0.75)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(bay.cx - sc.maxDx, bay.cy - sc.maxDy, sc.maxDx * 2, sc.maxDy * 2);
        ctx.restore();

        // 목표 마커 P
        ctx.fillStyle = 'rgba(34, 197, 94, 0.45)';
        ctx.font = 'bold 26px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('P', bay.cx, bay.cy);
      } else {
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
        ctx.lineWidth = 2;
        ctx.strokeRect(bay.x, bay.y, bay.w, bay.h);
      }
    }

    // 이동 궤적 그리기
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

    // 주차된 장애물 차량 그리기
    for (const obs of env.obstacles) {
      drawCar(obs.cx, obs.cy, obs.length, obs.width, obs.angle, obs.color, false);
    }

    // 8방향 센서 레이저선 시각화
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

        // 감지 끝점 표시
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(s.hitX, s.hitY, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 플레이어 / AI 차량 그리기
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

  let randomResetDelay = 0;

  function loop() {
    if (!env.done) {
      if (mode === 'manual') {
        const input = getManualInput();
        // 정지 상태에서도 좌/우 키를 누르면 앞바퀴 각도가 미리 보이도록 반영
        if (input.action === -1 && Math.abs(env.car.speed) <= 0.02) {
          env.car.steer = input.steer * env.carSpec.steerAngle;
        } else {
          env.step(input.action, input.steer);
        }
      } else if (mode === 'random') {
        env.step(getRandomAction());
      }
    } else if (mode === 'random') {
      // 랜덤 탐험 모드는 종료 후 잠깐 보여주고 자동 리셋
      randomResetDelay += 1;
      if (randomResetDelay > 35) {
        randomResetDelay = 0;
        resetSimulation();
      }
    }

    render();
    updateUI();
    requestAnimationFrame(loop);
  }

  updateUI();
  requestAnimationFrame(loop);
})();
