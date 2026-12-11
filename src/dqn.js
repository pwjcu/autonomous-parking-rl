/**
 * Lightweight Pure-JS DQN (12 -> 64 -> 64 -> 6)
 * Browser & Node.js compatible (zero dependencies)
 *
 * 구성 요소 (발표 슬라이드 3과 1:1 일치):
 *  - MLP 신경망: 12(상태) -> 64(은닉층1, ReLU) -> 64(은닉층2, ReLU) -> 6(행동별 Q값)
 *  - Experience Replay Buffer (링 버퍼, 무작위 미니배치 추출)
 *  - Target Network (Soft Update로 학습 안정화)
 *  - Double DQN + Huber Loss + Adam Optimizer
 *  - ε-greedy 탐험 전략
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ParkingDQNModule = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function randn() {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  class MLP {
    constructor(layerSizes = [12, 64, 64, 6]) {
      this.sizes = layerSizes.slice();
      this.weights = [];
      this.biases = [];

      // Adam 모멘트 버퍼
      this.mW = [];
      this.vW = [];
      this.mB = [];
      this.vB = [];
      this.adamStep = 0;

      for (let l = 0; l < this.sizes.length - 1; l++) {
        const inDim = this.sizes[l];
        const outDim = this.sizes[l + 1];
        const isLast = l === this.sizes.length - 2;
        const scale = isLast ? 0.05 : Math.sqrt(2.0 / inDim);

        const W = new Float32Array(outDim * inDim);
        const b = new Float32Array(outDim);
        for (let i = 0; i < W.length; i++) {
          W[i] = randn() * scale;
        }
        this.weights.push(W);
        this.biases.push(b);

        this.mW.push(new Float32Array(W.length));
        this.vW.push(new Float32Array(W.length));
        this.mB.push(new Float32Array(b.length));
        this.vB.push(new Float32Array(b.length));
      }
    }

    forward(input) {
      let a = input;
      const numLayers = this.weights.length;
      for (let l = 0; l < numLayers; l++) {
        const inDim = this.sizes[l];
        const outDim = this.sizes[l + 1];
        const W = this.weights[l];
        const b = this.biases[l];
        const next = new Float32Array(outDim);
        const isLast = l === numLayers - 1;

        for (let o = 0; o < outDim; o++) {
          let sum = b[o];
          const rowOffset = o * inDim;
          for (let i = 0; i < inDim; i++) {
            sum += W[rowOffset + i] * a[i];
          }
          next[o] = isLast ? sum : sum > 0 ? sum : 0;
        }
        a = next;
      }
      return a;
    }

    forwardWithCache(input) {
      const activations = [Float32Array.from(input)];
      const preActs = [];
      const numLayers = this.weights.length;
      let a = activations[0];

      for (let l = 0; l < numLayers; l++) {
        const inDim = this.sizes[l];
        const outDim = this.sizes[l + 1];
        const W = this.weights[l];
        const b = this.biases[l];
        const z = new Float32Array(outDim);
        const next = new Float32Array(outDim);
        const isLast = l === numLayers - 1;

        for (let o = 0; o < outDim; o++) {
          let sum = b[o];
          const rowOffset = o * inDim;
          for (let i = 0; i < inDim; i++) {
            sum += W[rowOffset + i] * a[i];
          }
          z[o] = sum;
          next[o] = isLast ? sum : sum > 0 ? sum : 0;
        }
        preActs.push(z);
        activations.push(next);
        a = next;
      }
      return { output: a, activations, preActs };
    }

    copyFrom(other, tau = 1.0) {
      const oneMinusTau = 1.0 - tau;
      for (let l = 0; l < this.weights.length; l++) {
        const W = this.weights[l];
        const oW = other.weights[l];
        for (let i = 0; i < W.length; i++) {
          W[i] = oneMinusTau * W[i] + tau * oW[i];
        }
        const b = this.biases[l];
        const ob = other.biases[l];
        for (let i = 0; i < b.length; i++) {
          b[i] = oneMinusTau * b[i] + tau * ob[i];
        }
      }
    }

    exportJSON() {
      const round = (arr) => Array.from(arr, (v) => Math.round(v * 10000) / 10000);
      return {
        sizes: this.sizes.slice(),
        weights: this.weights.map(round),
        biases: this.biases.map(round),
      };
    }

    importJSON(data) {
      if (!data || !data.sizes || !data.weights || !data.biases) {
        throw new Error('Invalid DQN model JSON format');
      }
      this.sizes = data.sizes.slice();
      this.weights = data.weights.map((arr) => Float32Array.from(arr));
      this.biases = data.biases.map((arr) => Float32Array.from(arr));
      this.mW = this.weights.map((w) => new Float32Array(w.length));
      this.vW = this.weights.map((w) => new Float32Array(w.length));
      this.mB = this.biases.map((b) => new Float32Array(b.length));
      this.vB = this.biases.map((b) => new Float32Array(b.length));
      this.adamStep = 0;
    }
  }

  class ReplayBuffer {
    constructor(capacity = 40000) {
      this.capacity = capacity;
      this.buffer = new Array(capacity);
      this.ptr = 0;
      this.size = 0;
    }

    push(state, action, reward, nextState, done) {
      this.buffer[this.ptr] = {
        s: Float32Array.from(state),
        a: action,
        r: reward,
        ns: Float32Array.from(nextState),
        d: done ? 1 : 0,
      };
      this.ptr = (this.ptr + 1) % this.capacity;
      if (this.size < this.capacity) this.size += 1;
    }

    sample(batchSize) {
      const batch = new Array(batchSize);
      for (let i = 0; i < batchSize; i++) {
        const idx = Math.floor(Math.random() * this.size);
        batch[i] = this.buffer[idx];
      }
      return batch;
    }
  }

  class DQNAgent {
    constructor(options = {}) {
      this.stateSize = options.stateSize || 12;
      this.actionSize = options.actionSize || 6;
      this.hidden = options.hidden || [64, 64];
      this.gamma = options.gamma !== undefined ? options.gamma : 0.97;
      this.lr = options.lr !== undefined ? options.lr : 0.0008;
      this.batchSize = options.batchSize || 64;
      this.tau = options.tau !== undefined ? options.tau : 0.008;
      this.epsilon = options.epsilonStart !== undefined ? options.epsilonStart : 1.0;
      this.epsilonMin = options.epsilonMin !== undefined ? options.epsilonMin : 0.05;
      this.epsilonDecay = options.epsilonDecay !== undefined ? options.epsilonDecay : 0.997;

      const sizes = [this.stateSize, ...this.hidden, this.actionSize];
      this.onlineNet = new MLP(sizes);
      this.targetNet = new MLP(sizes);
      this.targetNet.copyFrom(this.onlineNet, 1.0);

      this.replay = new ReplayBuffer(options.bufferSize || 50000);
      this.lastLoss = 0;
    }

    getQValues(state) {
      return Array.from(this.onlineNet.forward(state));
    }

    selectAction(state, greedy = false) {
      const qValues = this.onlineNet.forward(state);
      if (!greedy && Math.random() < this.epsilon) {
        return {
          action: Math.floor(Math.random() * this.actionSize),
          qValues: Array.from(qValues),
          explored: true,
        };
      }
      let bestIdx = 0;
      let bestVal = qValues[0];
      for (let i = 1; i < qValues.length; i++) {
        if (qValues[i] > bestVal) {
          bestVal = qValues[i];
          bestIdx = i;
        }
      }
      return {
        action: bestIdx,
        qValues: Array.from(qValues),
        explored: false,
      };
    }

    remember(state, action, reward, nextState, done) {
      this.replay.push(state, action, reward, nextState, done);
    }

    decayEpsilon() {
      this.epsilon = Math.max(this.epsilonMin, this.epsilon * this.epsilonDecay);
    }

    trainStep() {
      if (this.replay.size < this.batchSize) return 0;

      const batch = this.replay.sample(this.batchSize);
      const net = this.onlineNet;
      const numLayers = net.weights.length;

      // 미니배치 그래디언트 누산 버퍼
      const gW = net.weights.map((w) => new Float32Array(w.length));
      const gB = net.biases.map((b) => new Float32Array(b.length));

      let totalLoss = 0;
      const invBatch = 1.0 / this.batchSize;

      for (let bIdx = 0; bIdx < this.batchSize; bIdx++) {
        const exp = batch[bIdx];
        const { output, activations, preActs } = net.forwardWithCache(exp.s);

        // Double DQN 타깃 계산
        let targetQ = exp.r;
        if (!exp.d) {
          const nextOnlineQ = net.forward(exp.ns);
          let bestNextAction = 0;
          let bestOnlineVal = nextOnlineQ[0];
          for (let a = 1; a < this.actionSize; a++) {
            if (nextOnlineQ[a] > bestOnlineVal) {
              bestOnlineVal = nextOnlineQ[a];
              bestNextAction = a;
            }
          }
          const nextTargetQ = this.targetNet.forward(exp.ns);
          targetQ = exp.r + this.gamma * nextTargetQ[bestNextAction];
        }

        // Huber Loss (delta = 10.0)로 큰 보상 스파이크에서도 안정적 학습
        const tdError = output[exp.a] - targetQ;
        const absErr = Math.abs(tdError);
        const delta = 10.0;
        let dOutVal;
        if (absErr <= delta) {
          totalLoss += 0.5 * tdError * tdError;
          dOutVal = tdError;
        } else {
          totalLoss += delta * (absErr - 0.5 * delta);
          dOutVal = tdError > 0 ? delta : -delta;
        }

        // 역전파 (Backpropagation)
        let dA = new Float32Array(this.actionSize);
        dA[exp.a] = dOutVal * invBatch;

        for (let l = numLayers - 1; l >= 0; l--) {
          const inDim = net.sizes[l];
          const outDim = net.sizes[l + 1];
          const prevA = activations[l];
          const W = net.weights[l];
          const gradW = gW[l];
          const gradB = gB[l];

          const dPrevA = l > 0 ? new Float32Array(inDim) : null;
          const prevZ = l > 0 ? preActs[l - 1] : null;

          for (let o = 0; o < outDim; o++) {
            const dZ = dA[o];
            if (dZ === 0) continue;
            gradB[o] += dZ;
            const rowOffset = o * inDim;
            for (let i = 0; i < inDim; i++) {
              gradW[rowOffset + i] += dZ * prevA[i];
              if (dPrevA) {
                dPrevA[i] += W[rowOffset + i] * dZ;
              }
            }
          }

          if (dPrevA) {
            for (let i = 0; i < inDim; i++) {
              if (prevZ[i] <= 0) dPrevA[i] = 0;
            }
            dA = dPrevA;
          }
        }
      }

      // Adam 파라미터 업데이트
      net.adamStep += 1;
      const beta1 = 0.9;
      const beta2 = 0.999;
      const eps = 1e-8;
      const corr1 = 1 - Math.pow(beta1, net.adamStep);
      const corr2 = 1 - Math.pow(beta2, net.adamStep);

      for (let l = 0; l < numLayers; l++) {
        const W = net.weights[l];
        const mW = net.mW[l];
        const vW = net.vW[l];
        const gradW = gW[l];
        for (let i = 0; i < W.length; i++) {
          const g = Math.max(-5, Math.min(5, gradW[i]));
          mW[i] = beta1 * mW[i] + (1 - beta1) * g;
          vW[i] = beta2 * vW[i] + (1 - beta2) * g * g;
          const mHat = mW[i] / corr1;
          const vHat = vW[i] / corr2;
          W[i] -= (this.lr * mHat) / (Math.sqrt(vHat) + eps);
        }

        const b = net.biases[l];
        const mB = net.mB[l];
        const vB = net.vB[l];
        const gradB = gB[l];
        for (let i = 0; i < b.length; i++) {
          const g = Math.max(-5, Math.min(5, gradB[i]));
          mB[i] = beta1 * mB[i] + (1 - beta1) * g;
          vB[i] = beta2 * vB[i] + (1 - beta2) * g * g;
          const mHat = mB[i] / corr1;
          const vHat = vB[i] / corr2;
          b[i] -= (this.lr * mHat) / (Math.sqrt(vHat) + eps);
        }
      }

      // Target Network Soft Update
      this.targetNet.copyFrom(this.onlineNet, this.tau);
      this.lastLoss = totalLoss * invBatch;
      return this.lastLoss;
    }

    exportModel(meta = {}) {
      return {
        meta,
        network: this.onlineNet.exportJSON(),
      };
    }

    importModel(payload) {
      const netData = payload.network || payload;
      this.onlineNet.importJSON(netData);
      this.targetNet.copyFrom(this.onlineNet, 1.0);
    }
  }

  return {
    MLP,
    ReplayBuffer,
    DQNAgent,
  };
});
