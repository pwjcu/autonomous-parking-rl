/**
 * 2D Autonomous Parking Environment v2 (Browser & Node.js compatible)
 *
 * 2주차 업그레이드 (교수님 피드백 반영):
 *  - 5종 주차 시나리오 지원:
 *    1) fixed         : 기본 고정 직각주차 (1주차 기준선)
 *    2) random_slot   : 매 에피소드 빈 목표 주차칸이 랜덤으로 변경
 *    3) double_empty  : 인접 2칸 연속 빈 공간 (여유 공간 변수)
 *    4) double_parked : 통로에 이중주차 장애물 차량 배치 (회피 기동)
 *    5) parallel      : 도로 가장자리 평행주차 (수평 정렬)
 *
 * State (12 floats, 차량 기준 ego-centric 정규화):
 *  [0..7]  8방향 초음파/레이저 센서 정규화 거리 (0 = 충돌, 1 = 최대 감지거리 이상)
 *  [8]     차량 기준 전/후방 목표 상대 거리 (-1 ~ 1)
 *  [9]     차량 기준 좌/우방 목표 상대 거리 (-1 ~ 1)
 *  [10]    목표 주차칸 기준 차량 정렬 각도 오차 (-1 ~ 1)
 *  [11]    현재 차량 속도 (-1 ~ 1)
 *
 * Actions (RL용 이산 행동 6개 + 수동운전 관성 감속 -1):
 *  0: 전진  1: 후진  2: 좌회전+전진  3: 우회전+전진  4: 좌회전+후진  5: 우회전+후진
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ParkingEnvModule = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ACTIONS = [
    { id: 0, name: '전진', short: '전진', throttle: 1, steer: 0 },
    { id: 1, name: '후진', short: '후진', throttle: -1, steer: 0 },
    { id: 2, name: '좌회전+전진', short: '좌+전', throttle: 1, steer: -1 },
    { id: 3, name: '우회전+전진', short: '우+전', throttle: 1, steer: 1 },
    { id: 4, name: '좌회전+후진', short: '좌+후', throttle: -1, steer: -1 },
    { id: 5, name: '우회전+후진', short: '우+후', throttle: -1, steer: 1 },
  ];

  const SCENARIOS = {
    fixed: {
      id: 'fixed',
      name: '기본 고정 직각주차',
      short: '고정 직각',
      desc: '1주차 기준선: 중앙 상단 1칸 고정 목표',
    },
    random_slot: {
      id: 'random_slot',
      name: '랜덤 빈칸 직각주차',
      short: '랜덤 빈칸',
      desc: '피드백 반영: 매 에피소드 빈 목표칸 위치가 무작위로 변경',
    },
    double_empty: {
      id: 'double_empty',
      name: '2칸 연속 빈 공간',
      short: '2칸 빈공간',
      desc: '피드백 반영: 인접 2칸이 모두 비어 있어 여유 공간이 넓은 상황',
    },
    double_parked: {
      id: 'double_parked',
      name: '이중주차 장애물',
      short: '이중주차',
      desc: '피드백 반영: 통로에 이중주차된 차량을 회피해 목표칸에 진입',
    },
    parallel: {
      id: 'parallel',
      name: '평행주차 (수평)',
      short: '평행주차',
      desc: '피드백 반영: 앞뒤 차량 사이 수평 공간에 평행 정렬 주차',
    },
  };

  // 차량 기준 8방향 센서 각도 (라디안)
  const SENSOR_ANGLES = [
    0,
    Math.PI / 4,
    Math.PI / 2,
    (3 * Math.PI) / 4,
    Math.PI,
    -(3 * Math.PI) / 4,
    -Math.PI / 2,
    -Math.PI / 4,
  ];

  const SENSOR_LABELS = ['전', '우전', '우', '우후', '후', '좌후', '좌', '좌전'];

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function normalizeAngle(rad) {
    let a = rad;
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }

  // 목표 주차칸 방향(직각: ±90°, 평행: 0°/180°) 기준 가장 가까운 정렬 각도 오차 반환 (-PI/2 ~ PI/2)
  function parkingAngleError(angle, targetAngle = Math.PI / 2) {
    const errA = normalizeAngle(angle - targetAngle);
    const errB = normalizeAngle(angle - normalizeAngle(targetAngle + Math.PI));
    return Math.abs(errA) < Math.abs(errB) ? errA : errB;
  }

  function getRectCorners(cx, cy, length, width, angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const hl = length / 2;
    const hw = width / 2;
    return [
      { x: cx + hl * cos - hw * sin, y: cy + hl * sin + hw * cos },
      { x: cx + hl * cos + hw * sin, y: cy + hl * sin - hw * cos },
      { x: cx - hl * cos + hw * sin, y: cy - hl * sin - hw * cos },
      { x: cx - hl * cos - hw * sin, y: cy - hl * sin + hw * cos },
    ];
  }

  // SAT(분리축 정리) 기반 두 회전 사각형 충돌 판정
  function polygonsIntersect(polyA, polyB) {
    const polys = [polyA, polyB];
    for (let p = 0; p < 2; p++) {
      const poly = polys[p];
      for (let i = 0; i < poly.length; i++) {
        const j = (i + 1) % poly.length;
        const axisX = -(poly[j].y - poly[i].y);
        const axisY = poly[j].x - poly[i].x;

        let minA = Infinity, maxA = -Infinity;
        for (let k = 0; k < polyA.length; k++) {
          const proj = polyA[k].x * axisX + polyA[k].y * axisY;
          if (proj < minA) minA = proj;
          if (proj > maxA) maxA = proj;
        }

        let minB = Infinity, maxB = -Infinity;
        for (let k = 0; k < polyB.length; k++) {
          const proj = polyB[k].x * axisX + polyB[k].y * axisY;
          if (proj < minB) minB = proj;
          if (proj > maxB) maxB = proj;
        }

        if (maxA < minB || maxB < minA) return false;
      }
    }
    return true;
  }

  function raySegmentIntersection(ox, oy, dx, dy, x1, y1, x2, y2) {
    const sx = x2 - x1;
    const sy = y2 - y1;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-8) return null;

    const qpx = x1 - ox;
    const qpy = y1 - oy;
    const t = (qpx * sy - qpy * sx) / denom;
    const u = (qpx * dy - qpy * dx) / denom;

    if (t >= 0 && u >= 0 && u <= 1) return t;
    return null;
  }

  class ParkingEnv {
    constructor(options = {}) {
      this.width = 800;
      this.height = 560;
      this.wallMargin = 20;

      this.carSpec = {
        length: 72,
        width: 38,
        wheelbase: 38,
        maxSpeed: 2.7,
        maxReverse: -2.1,
        accel: 0.24,
        brakeAccel: 0.55,
        friction: 0.84,
        steerAngle: 0.68,
      };

      // 직각 주차 기본 성공 기준 (중앙 ±11×14px, 각도 ±8°)
      this.successCriteria = {
        maxDx: 11,
        maxDy: 14,
        maxAngleRad: 0.14,
      };

      this.sensorRange = 220;
      this.maxSteps = options.maxSteps || 900;
      this.randomizeStart = options.randomizeStart !== undefined ? options.randomizeStart : false;
      this.scenario = options.scenario && SCENARIOS[options.scenario] ? options.scenario : 'fixed';

      // 보상 파라미터 (잠재력 기반 변화량 보상으로 꼼수 방지)
      this.rewardConfig = {
        success: 200,
        collision: -100,
        timeout: -50,
        distanceWeight: 0.65,
        alignmentDeltaWeight: 12.0, // 주차칸 근처에서 각도 정렬이 개선될 때만 +보상 (제자리 꼼수 차단)
        stepPenalty: -0.06,
      };

      this.reset();
    }

    setScenario(scenarioId) {
      if (SCENARIOS[scenarioId]) {
        this.scenario = scenarioId;
      }
      return this.reset();
    }

    _buildScenarioLayout() {
      this.bays = [];
      this.targetBays = [];
      this.obstacles = [];

      const parkedColors = ['#475569', '#3b82f6', '#64748b', '#6366f1', '#4b5563', '#0ea5e9'];
      let colorIdx = 0;

      if (this.scenario === 'parallel') {
        // 평행주차 레이아웃: 상단 연석 옆 가로 주차 구획 4칸 (인덱스 2번이 빈 목표칸)
        const bayW = 128;
        const bayH = 74;
        const startX = 144; // 4 * 128 = 512 -> 144..656
        const topY = this.wallMargin;

        for (let i = 0; i < 4; i++) {
          const x = startX + i * bayW;
          const isTarget = i === 2;
          const bay = {
            id: `para-top-${i}`,
            x,
            y: topY,
            w: bayW,
            h: bayH,
            cx: x + bayW / 2,
            cy: topY + bayH / 2,
            row: 'top',
            isTarget,
            targetAngle: 0, // 수평 정렬 (0° / 180°)
            maxDx: 18,
            maxDy: 11,
            maxAngleRad: 0.14,
          };
          this.bays.push(bay);
          if (isTarget) {
            this.targetBays.push(bay);
          } else {
            this.obstacles.push({
              id: `car-para-${i}`,
              cx: bay.cx,
              cy: bay.cy,
              length: 76,
              width: 38,
              angle: 0,
              color: parkedColors[colorIdx++ % parkedColors.length],
              isDoubleParked: false,
            });
          }
        }

        // 하단 배경 주차칸 (주차장 분위기 & 통로 경계)
        const bottomY = this.height - this.wallMargin - bayH;
        for (let i = 0; i < 4; i++) {
          const x = startX + i * bayW;
          const bay = {
            id: `para-bot-${i}`,
            x,
            y: bottomY,
            w: bayW,
            h: bayH,
            cx: x + bayW / 2,
            cy: bottomY + bayH / 2,
            row: 'bottom',
            isTarget: false,
            targetAngle: 0,
            maxDx: 18,
            maxDy: 11,
            maxAngleRad: 0.14,
          };
          this.bays.push(bay);
          if (i !== 1) {
            this.obstacles.push({
              id: `car-para-bot-${i}`,
              cx: bay.cx,
              cy: bay.cy,
              length: 76,
              width: 38,
              angle: Math.PI,
              color: parkedColors[colorIdx++ % parkedColors.length],
              isDoubleParked: false,
            });
          }
        }
      } else {
        // 직각주차 기반 레이아웃 (fixed / random_slot / double_empty / double_parked)
        const bayWidth = 84;
        const bayDepth = 122;
        const startX = 190;
        const topY = this.wallMargin;
        const bottomY = this.height - this.wallMargin - bayDepth;

        let targetIndices = [2];
        if (this.scenario === 'random_slot') {
          targetIndices = [Math.floor(Math.random() * 5)];
        } else if (this.scenario === 'double_empty') {
          // 인접한 2칸(예: 2번 & 3번)이 동시에 비어있음
          targetIndices = [2, 3];
        } else if (this.scenario === 'double_parked') {
          targetIndices = [2];
        }

        for (let i = 0; i < 5; i++) {
          const x = startX + i * bayWidth;
          const isTarget = targetIndices.includes(i);
          const bay = {
            id: `top-${i}`,
            x,
            y: topY,
            w: bayWidth,
            h: bayDepth,
            cx: x + bayWidth / 2,
            cy: topY + bayDepth / 2 + 4,
            row: 'top',
            isTarget,
            targetAngle: Math.PI / 2,
            maxDx: this.successCriteria.maxDx,
            maxDy: this.successCriteria.maxDy,
            maxAngleRad: this.successCriteria.maxAngleRad,
          };
          this.bays.push(bay);

          if (isTarget) {
            this.targetBays.push(bay);
          } else {
            this.obstacles.push({
              id: `car-top-${i}`,
              cx: bay.cx,
              cy: bay.cy,
              length: 72,
              width: 38,
              angle: Math.PI / 2,
              color: parkedColors[colorIdx++ % parkedColors.length],
              isDoubleParked: false,
            });
          }
        }

        // 하단 주차칸
        for (let i = 0; i < 5; i++) {
          const x = startX + i * bayWidth;
          const bay = {
            id: `bottom-${i}`,
            x,
            y: bottomY,
            w: bayWidth,
            h: bayDepth,
            cx: x + bayWidth / 2,
            cy: bottomY + bayDepth / 2 - 4,
            row: 'bottom',
            isTarget: false,
            targetAngle: Math.PI / 2,
            maxDx: this.successCriteria.maxDx,
            maxDy: this.successCriteria.maxDy,
            maxAngleRad: this.successCriteria.maxAngleRad,
          };
          this.bays.push(bay);
          if (i !== 1) {
            this.obstacles.push({
              id: `car-bottom-${i}`,
              cx: bay.cx,
              cy: bay.cy,
              length: 72,
              width: 38,
              angle: -Math.PI / 2,
              color: parkedColors[colorIdx++ % parkedColors.length],
              isDoubleParked: false,
            });
          }
        }

        // 이중주차 시나리오: 통로 상단 측(top-1 앞쪽)에 이중주차 차량 1대 추가
        if (this.scenario === 'double_parked') {
          this.obstacles.push({
            id: 'car-double-parked',
            cx: 298,
            cy: 196,
            length: 72,
            width: 38,
            angle: 0,
            color: '#f97316', // 눈에 띄는 주황색 이중주차 차량
            isDoubleParked: true,
          });
        }
      }

      // 기본 대표 목표칸 (2칸 빈 공간에서는 매 스텝 차량에서 가장 가까운 목표칸을 동적으로 선택)
      this.targetBay = this.targetBays[0];

      // 충돌 및 레이캐스트용 기하 데이터 계산
      this.obstaclePolygons = this.obstacles.map((obs) =>
        getRectCorners(obs.cx, obs.cy, obs.length, obs.width, obs.angle)
      );

      this.wallSegments = [
        [this.wallMargin, this.wallMargin, this.width - this.wallMargin, this.wallMargin],
        [this.width - this.wallMargin, this.wallMargin, this.width - this.wallMargin, this.height - this.wallMargin],
        [this.width - this.wallMargin, this.height - this.wallMargin, this.wallMargin, this.height - this.wallMargin],
        [this.wallMargin, this.height - this.wallMargin, this.wallMargin, this.wallMargin],
      ];

      this.raySegments = [...this.wallSegments];
      for (const poly of this.obstaclePolygons) {
        for (let i = 0; i < 4; i++) {
          const a = poly[i];
          const b = poly[(i + 1) % 4];
          this.raySegments.push([a.x, a.y, b.x, b.y]);
        }
      }
    }

    _getActiveTargetBay() {
      if (this.targetBays.length <= 1) return this.targetBays[0];
      let best = this.targetBays[0];
      let bestDist = Infinity;
      for (const bay of this.targetBays) {
        const d = Math.hypot(bay.cx - this.car.x, bay.cy - this.car.y);
        if (d < bestDist) {
          bestDist = d;
          best = bay;
        }
      }
      return best;
    }

    reset() {
      this._buildScenarioLayout();

      const jitterX = this.randomizeStart ? (Math.random() - 0.5) * 70 : 0;
      const jitterY = this.randomizeStart ? (Math.random() - 0.5) * 44 : 0;
      const jitterAngle = this.randomizeStart ? (Math.random() - 0.5) * 0.35 : 0;

      if (this.scenario === 'parallel') {
        this.car = {
          x: 245 + jitterX,
          y: 175 + jitterY * 0.6,
          angle: 0 + jitterAngle * 0.6,
          speed: 0,
          steer: 0,
        };
      } else if (this.scenario === 'double_parked') {
        this.car = {
          x: 155 + jitterX * 0.6,
          y: 305 + jitterY * 0.6,
          angle: 0 + jitterAngle,
          speed: 0,
          steer: 0,
        };
      } else {
        this.car = {
          x: 165 + jitterX,
          y: 280 + jitterY,
          angle: 0 + jitterAngle,
          speed: 0,
          steer: 0,
        };
      }

      this.targetBay = this._getActiveTargetBay();
      this.steps = 0;
      this.done = false;
      this.status = 'running';
      this.totalReward = 0;
      this.lastReward = 0;
      this.lastAction = -1;
      this.lastRewardBreakdown = {
        distance: 0,
        alignment: 0,
        stepPenalty: 0,
        terminal: 0,
      };
      this.trail = [{ x: this.car.x, y: this.car.y }];

      this.prevDist = this._distanceToTarget(this.targetBay);
      this.prevAlignScore = this._alignmentScore(this.targetBay, this.prevDist);
      this.sensors = this._computeSensors();
      return this.getState();
    }

    _distanceToTarget(bay) {
      return Math.hypot(bay.cx - this.car.x, bay.cy - this.car.y);
    }

    _alignmentScore(bay, dist) {
      if (dist >= 135) return 0;
      const angleErrNorm = Math.abs(parkingAngleError(this.car.angle, bay.targetAngle)) / (Math.PI / 2);
      const proximity = 1 - dist / 135;
      return (1 - angleErrNorm) * proximity;
    }

    _computeSensors() {
      const readings = [];
      for (let i = 0; i < SENSOR_ANGLES.length; i++) {
        const rayAngle = this.car.angle + SENSOR_ANGLES[i];
        const dx = Math.cos(rayAngle);
        const dy = Math.sin(rayAngle);

        let minDist = this.sensorRange;
        for (let s = 0; s < this.raySegments.length; s++) {
          const seg = this.raySegments[s];
          const hit = raySegmentIntersection(
            this.car.x,
            this.car.y,
            dx,
            dy,
            seg[0],
            seg[1],
            seg[2],
            seg[3]
          );
          if (hit !== null && hit < minDist) minDist = hit;
        }

        readings.push({
          label: SENSOR_LABELS[i],
          angle: rayAngle,
          distance: minDist,
          normalized: minDist / this.sensorRange,
          hitX: this.car.x + dx * minDist,
          hitY: this.car.y + dy * minDist,
        });
      }
      return readings;
    }

    _checkCollision() {
      const carPoly = getRectCorners(
        this.car.x,
        this.car.y,
        this.carSpec.length,
        this.carSpec.width,
        this.car.angle
      );

      for (const pt of carPoly) {
        if (
          pt.x <= this.wallMargin ||
          pt.x >= this.width - this.wallMargin ||
          pt.y <= this.wallMargin ||
          pt.y >= this.height - this.wallMargin
        ) {
          return true;
        }
      }

      for (const obsPoly of this.obstaclePolygons) {
        if (polygonsIntersect(carPoly, obsPoly)) return true;
      }
      return false;
    }

    getParkingDiagnostics() {
      const bay = this._getActiveTargetBay();
      const dx = Math.abs(this.car.x - bay.cx);
      const dy = Math.abs(this.car.y - bay.cy);
      const angleErr = Math.abs(parkingAngleError(this.car.angle, bay.targetAngle));

      const posOk = dx <= bay.maxDx && dy <= bay.maxDy;
      const angleOk = angleErr <= bay.maxAngleRad;
      return {
        bay,
        dx,
        dy,
        angleErrDeg: (angleErr * 180) / Math.PI,
        posOk,
        angleOk,
        parked: posOk && angleOk,
      };
    }

    _checkParked() {
      for (const bay of this.targetBays) {
        const dx = Math.abs(this.car.x - bay.cx);
        const dy = Math.abs(this.car.y - bay.cy);
        const angleErr = Math.abs(parkingAngleError(this.car.angle, bay.targetAngle));
        if (dx <= bay.maxDx && dy <= bay.maxDy && angleErr <= bay.maxAngleRad) {
          this.targetBay = bay;
          return true;
        }
      }
      return false;
    }

    step(actionId, manualSteerOverride = null) {
      if (this.done) {
        return {
          state: this.getState(),
          reward: 0,
          done: true,
          status: this.status,
        };
      }

      this.steps += 1;
      this.lastAction = actionId;

      if (actionId >= 0 && actionId < ACTIONS.length) {
        const act = ACTIONS[actionId];
        const isBraking =
          (this.car.speed > 0.05 && act.throttle < 0) ||
          (this.car.speed < -0.05 && act.throttle > 0);
        const stepAccel = isBraking ? this.carSpec.brakeAccel : this.carSpec.accel;

        this.car.speed = clamp(
          this.car.speed + act.throttle * stepAccel,
          this.carSpec.maxReverse,
          this.carSpec.maxSpeed
        );
        this.car.steer = act.steer * this.carSpec.steerAngle;
      } else {
        this.car.speed *= this.carSpec.friction;
        if (Math.abs(this.car.speed) < 0.04) this.car.speed = 0;
        if (manualSteerOverride !== null) {
          this.car.steer = manualSteerOverride * this.carSpec.steerAngle;
        } else {
          this.car.steer *= 0.7;
        }
      }

      if (Math.abs(this.car.speed) > 0.01) {
        this.car.x += Math.cos(this.car.angle) * this.car.speed;
        this.car.y += Math.sin(this.car.angle) * this.car.speed;
        const angularVel = (this.car.speed / this.carSpec.wheelbase) * Math.tan(this.car.steer);
        this.car.angle = normalizeAngle(this.car.angle + angularVel);
      }

      const lastPt = this.trail[this.trail.length - 1];
      if (!lastPt || Math.hypot(this.car.x - lastPt.x, this.car.y - lastPt.y) > 6) {
        this.trail.push({ x: this.car.x, y: this.car.y });
        if (this.trail.length > 320) this.trail.shift();
      }

      this.targetBay = this._getActiveTargetBay();
      this.sensors = this._computeSensors();

      // 보상 계산 (잠재력 기반 거리 + 각도 정렬 변화량)
      const currDist = this._distanceToTarget(this.targetBay);
      const distDelta = this.prevDist - currDist;
      const distReward = distDelta * this.rewardConfig.distanceWeight;
      this.prevDist = currDist;

      const currAlignScore = this._alignmentScore(this.targetBay, currDist);
      const alignReward = (currAlignScore - this.prevAlignScore) * this.rewardConfig.alignmentDeltaWeight;
      this.prevAlignScore = currAlignScore;

      const stepPenalty = this.rewardConfig.stepPenalty;
      let terminalReward = 0;

      if (this._checkCollision()) {
        terminalReward = this.rewardConfig.collision;
        this.done = true;
        this.status = 'collision';
      } else if (this._checkParked()) {
        terminalReward = this.rewardConfig.success;
        this.done = true;
        this.status = 'success';
      } else if (this.steps >= this.maxSteps) {
        terminalReward = this.rewardConfig.timeout;
        this.done = true;
        this.status = 'timeout';
      }

      const reward = distReward + alignReward + stepPenalty + terminalReward;
      this.lastReward = reward;
      this.totalReward += reward;
      this.lastRewardBreakdown = {
        distance: distReward,
        alignment: alignReward,
        stepPenalty,
        terminal: terminalReward,
      };

      return {
        state: this.getState(),
        reward,
        done: this.done,
        status: this.status,
      };
    }

    /**
     * RL 학습/추론용 다중 프레임 스텝 (frameSkip 프레임 동안 동일 행동 유지)
     */
    stepRL(actionId, frameSkip = 4) {
      let accReward = 0;
      let res = null;
      for (let i = 0; i < frameSkip; i++) {
        res = this.step(actionId);
        accReward += res.reward;
        if (res.done) break;
      }
      return {
        state: res.state,
        reward: accReward,
        done: res.done,
        status: res.status,
      };
    }

    /**
     * 차량 기준(ego-centric) 12차원 정규화 상태 벡터 반환
     */
    getState() {
      const bay = this.targetBay;
      const sensorVec = this.sensors.map((s) => s.normalized);

      // 월드 좌표 차이 -> 차량 진행 방향 기준 (전/후방, 좌/우방)으로 회전 변환
      const worldDx = bay.cx - this.car.x;
      const worldDy = bay.cy - this.car.y;
      const cos = Math.cos(-this.car.angle);
      const sin = Math.sin(-this.car.angle);
      const localForward = clamp((worldDx * cos - worldDy * sin) / 450, -1, 1);
      const localRight = clamp((worldDx * sin + worldDy * cos) / 450, -1, 1);

      const angleErr = parkingAngleError(this.car.angle, bay.targetAngle) / (Math.PI / 2);
      const normSpeed = this.car.speed / this.carSpec.maxSpeed;

      return [...sensorVec, localForward, localRight, angleErr, normSpeed];
    }

    getStateSize() {
      return 12;
    }

    getActionSize() {
      return ACTIONS.length;
    }
  }

  return {
    ParkingEnv,
    ACTIONS,
    SCENARIOS,
    SENSOR_LABELS,
    getRectCorners,
    parkingAngleError,
  };
});
