/**
 * 2D Autonomous Parking Environment (Pure JS - Browser & Node.js compatible)
 *
 * State (12 floats):
 *  [0..7]  8방향 초음파/레이저 센서 정규화 거리 (0 = 충돌, 1 = 최대 감지거리 이상)
 *  [8]     목표 주차칸 중심과의 상대 X 거리 (-1 ~ 1)
 *  [9]     목표 주차칸 중심과의 상대 Y 거리 (-1 ~ 1)
 *  [10]    주차칸 정렬 각도 오차 (-1 ~ 1, 전면 -90도 / 후면 +90도 모두 허용)
 *  [11]    현재 차량 속도 (-1 ~ 1)
 *
 * Actions (RL용 이산 행동 6개 + 수동운전 정지용 -1):
 *  0: 전진 (Forward)
 *  1: 후진 (Reverse)
 *  2: 좌회전 + 전진 (Forward Left)
 *  3: 우회전 + 전진 (Forward Right)
 *  4: 좌회전 + 후진 (Reverse Left)
 *  5: 우회전 + 후진 (Reverse Right)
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
    { id: 0, name: '전진', throttle: 1, steer: 0 },
    { id: 1, name: '후진', throttle: -1, steer: 0 },
    { id: 2, name: '좌회전+전진', throttle: 1, steer: -1 },
    { id: 3, name: '우회전+전진', throttle: 1, steer: 1 },
    { id: 4, name: '좌회전+후진', throttle: -1, steer: -1 },
    { id: 5, name: '우회전+후진', throttle: -1, steer: 1 },
  ];

  // 차량 기준 8방향 센서 각도 (라디안)
  const SENSOR_ANGLES = [
    0,                  // 전방
    Math.PI / 4,        // 우전방
    Math.PI / 2,        // 우측
    (3 * Math.PI) / 4,  // 우후방
    Math.PI,            // 후방
    -(3 * Math.PI) / 4, // 좌후방
    -Math.PI / 2,       // 좌측
    -Math.PI / 4,       // 좌전방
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

  // 전면(-90도) 또는 후면(+90도) 중 더 가까운 정렬 기준과의 각도 오차 반환 (-PI/2 ~ PI/2)
  function parkingAngleError(angle) {
    const errFront = normalizeAngle(angle - (-Math.PI / 2));
    const errRear = normalizeAngle(angle - (Math.PI / 2));
    return Math.abs(errFront) < Math.abs(errRear) ? errFront : errRear;
  }

  // 회전된 사각형의 4개 꼭짓점 반환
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

  // SAT(분리축 정리) 기반 두 볼록 다각형(사각형) 충돌 판정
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

        if (maxA < minB || maxB < minA) {
          return false;
        }
      }
    }
    return true;
  }

  // 레이(원점 + 방향벡터)와 선분(x1,y1)-(x2,y2) 교차 거리 계산
  function raySegmentIntersection(ox, oy, dx, dy, x1, y1, x2, y2) {
    const sx = x2 - x1;
    const sy = y2 - y1;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-8) return null;

    const qpx = x1 - ox;
    const qpy = y1 - oy;
    const t = (qpx * sy - qpy * sx) / denom;
    const u = (qpx * dy - qpy * dx) / denom;

    if (t >= 0 && u >= 0 && u <= 1) {
      return t;
    }
    return null;
  }

  class ParkingEnv {
    constructor(options = {}) {
      this.width = 800;
      this.height = 560;
      this.wallMargin = 20;

      // 차량 물리 파라미터 (Bicycle Model - 좁은 주차장에서도 조작이 직관적이도록 튜닝)
      this.carSpec = {
        length: 72,
        width: 38,
        wheelbase: 38,     // 회전 반경을 줄여 주차장 내 선회가 수월하도록 조정
        maxSpeed: 2.7,     // 정밀 조작이 쉽도록 최고 속도 적정화
        maxReverse: -2.1,
        accel: 0.24,
        brakeAccel: 0.55,  // 전진↔후진 전환 시 밀리지 않고 빠르게 제동
        friction: 0.84,
        steerAngle: 0.68,  // 약 39도 (주차장 선회용 최대 조향각)
      };

      // 주차 성공 판정 기준 (정확한 중앙 정렬 + 반듯한 각도 요구)
      this.successCriteria = {
        maxDx: 11,         // 좌우 중심 오차 11px 이내 (주차선 안쪽 여유 확보)
        maxDy: 14,         // 앞뒤 중심 오차 14px 이내 (차량이 통로로 튀어나오지 않음)
        maxAngleRad: 0.14, // 약 ±8도 이내로 반듯하게 정렬
      };

      this.sensorRange = 220;
      this.maxSteps = options.maxSteps || 900; // 여유로운 주행 시간 (60fps 기준 약 15초 주행)
      this.randomizeStart = options.randomizeStart !== undefined ? options.randomizeStart : false;

      // 보상 파라미터 (2주차 DQN 튜닝 시 여기서 쉽게 조절)
      this.rewardConfig = {
        success: 200,
        collision: -100,
        timeout: -50,
        distanceWeight: 0.65,
        alignmentBonus: 0.15,
        stepPenalty: -0.05,
      };

      this._buildParkingLot();
      this.reset();
    }

    _buildParkingLot() {
      // 상단 5개, 하단 5개 직각 주차 구획 생성
      const bayWidth = 84;
      const bayDepth = 122;
      const startX = 190; // 5 * 84 = 420 -> 190..610 (중앙 정렬)
      const topY = this.wallMargin;
      const bottomY = this.height - this.wallMargin - bayDepth;

      this.bays = [];
      this.obstacles = [];

      const parkedColors = ['#475569', '#3b82f6', '#64748b', '#6366f1', '#4b5563', '#0ea5e9'];
      let colorIdx = 0;

      // 상단 주차칸 (인덱스 2번이 목표 빈칸)
      for (let i = 0; i < 5; i++) {
        const x = startX + i * bayWidth;
        const isTarget = i === 2;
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
        };
        this.bays.push(bay);

        if (isTarget) {
          this.targetBay = bay;
        } else {
          // 주차된 장애물 차량 배치
          this.obstacles.push({
            id: `car-top-${i}`,
            cx: bay.cx,
            cy: bay.cy,
            length: 72,
            width: 38,
            angle: Math.PI / 2,
            color: parkedColors[colorIdx++ % parkedColors.length],
          });
        }
      }

      // 하단 주차칸 (배경 주차 차량 배치)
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
        };
        this.bays.push(bay);

        // 1번 칸만 비워두고 나머지는 주차된 차량으로 채움
        if (i !== 1) {
          this.obstacles.push({
            id: `car-bottom-${i}`,
            cx: bay.cx,
            cy: bay.cy,
            length: 72,
            width: 38,
            angle: -Math.PI / 2,
            color: parkedColors[colorIdx++ % parkedColors.length],
          });
        }
      }

      // 충돌 및 레이캐스트용 세그먼트/폴리곤 사전 계산
      this.obstaclePolygons = this.obstacles.map((obs) =>
        getRectCorners(obs.cx, obs.cy, obs.length, obs.width, obs.angle)
      );

      this.wallSegments = [
        // 외벽 4면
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

    reset() {
      const jitterX = this.randomizeStart ? (Math.random() - 0.5) * 90 : 0;
      const jitterY = this.randomizeStart ? (Math.random() - 0.5) * 60 : 0;
      const jitterAngle = this.randomizeStart ? (Math.random() - 0.5) * 0.45 : 0;

      this.car = {
        x: 165 + jitterX,
        y: 280 + jitterY,
        angle: 0 + jitterAngle, // 오른쪽을 향함
        speed: 0,
        steer: 0,
      };

      this.steps = 0;
      this.done = false;
      this.status = 'running'; // 'running' | 'success' | 'collision' | 'timeout'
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

      this.prevDist = this._distanceToTarget();
      this.sensors = this._computeSensors();
      return this.getState();
    }

    _distanceToTarget() {
      const dx = this.targetBay.cx - this.car.x;
      const dy = this.targetBay.cy - this.car.y;
      return Math.hypot(dx, dy);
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
          if (hit !== null && hit < minDist) {
            minDist = hit;
          }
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

      // 외벽 충돌 체크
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

      // 주차된 차량과 충돌 체크
      for (const obsPoly of this.obstaclePolygons) {
        if (polygonsIntersect(carPoly, obsPoly)) {
          return true;
        }
      }
      return false;
    }

    getParkingDiagnostics() {
      const dx = Math.abs(this.car.x - this.targetBay.cx);
      const dy = Math.abs(this.car.y - this.targetBay.cy);
      const angleErr = Math.abs(parkingAngleError(this.car.angle));

      const posOk = dx <= this.successCriteria.maxDx && dy <= this.successCriteria.maxDy;
      const angleOk = angleErr <= this.successCriteria.maxAngleRad;
      return {
        dx,
        dy,
        angleErrDeg: (angleErr * 180) / Math.PI,
        posOk,
        angleOk,
        parked: posOk && angleOk,
      };
    }

    _checkParked() {
      return this.getParkingDiagnostics().parked;
    }

    /**
     * actionId: 0~5 (RL 이산 행동) 또는 -1 (수동 운전 중 가속 입력 없음: 감속/관성)
     * manualSteerOverride: 수동 운전 시 관성 주행 중에도 좌/우 조향 유지용 (-1, 0, 1)
     */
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
        // 진행 방향과 반대 페달을 밟으면 강한 제동 적용 (전진↔후진 전환이 빠르고 깔끔해짐)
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
        // 가속 입력 없음: 자연 감속 (수동 운전 시 핸들만 꺾은 상태 유지 지원)
        this.car.speed *= this.carSpec.friction;
        if (Math.abs(this.car.speed) < 0.04) this.car.speed = 0;
        if (manualSteerOverride !== null) {
          this.car.steer = manualSteerOverride * this.carSpec.steerAngle;
        } else {
          this.car.steer *= 0.7;
        }
      }

      // Bicycle kinematics 업데이트
      if (Math.abs(this.car.speed) > 0.01) {
        this.car.x += Math.cos(this.car.angle) * this.car.speed;
        this.car.y += Math.sin(this.car.angle) * this.car.speed;
        const angularVel = (this.car.speed / this.carSpec.wheelbase) * Math.tan(this.car.steer);
        this.car.angle = normalizeAngle(this.car.angle + angularVel);
      }

      // 궤적 기록 (시각화용)
      const lastPt = this.trail[this.trail.length - 1];
      if (!lastPt || Math.hypot(this.car.x - lastPt.x, this.car.y - lastPt.y) > 6) {
        this.trail.push({ x: this.car.x, y: this.car.y });
        if (this.trail.length > 260) this.trail.shift();
      }

      // 센서 갱신
      this.sensors = this._computeSensors();

      // 보상 계산
      const currDist = this._distanceToTarget();
      const distDelta = this.prevDist - currDist;
      const distReward = distDelta * this.rewardConfig.distanceWeight;
      this.prevDist = currDist;

      const angleErrNorm = Math.abs(parkingAngleError(this.car.angle)) / (Math.PI / 2);
      const alignReward =
        currDist < 110 ? (1 - angleErrNorm) * this.rewardConfig.alignmentBonus : 0;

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
     * DQN 신경망 입력용 12차원 상태 벡터 반환
     */
    getState() {
      const sensorVec = this.sensors.map((s) => s.normalized);
      const dx = (this.targetBay.cx - this.car.x) / this.width;
      const dy = (this.targetBay.cy - this.car.y) / this.height;
      const angleErr = parkingAngleError(this.car.angle) / (Math.PI / 2);
      const normSpeed = this.car.speed / this.carSpec.maxSpeed;

      return [...sensorVec, dx, dy, angleErr, normSpeed];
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
    SENSOR_LABELS,
    getRectCorners,
    parkingAngleError,
  };
});
