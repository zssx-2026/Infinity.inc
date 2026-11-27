/* src/model.js - expanded from InfinityPackageManager/InfinityPackageManager/bundle.js.
 * Regenerate with: node work/ipm-expand.mjs
 */
"use strict";
var runtime = require("./_bundle-runtime.js");
var requireModule = runtime.requireModule;
runtime.define("src/model.js", function (exports2, module2) {
  "use strict";
  var fs = require("fs");
  var path2 = require("path");
  var os = require("os");
  var VOCAB = 256;
  var EMBED_DIM = 512;
  var H1 = 4608;
  var H2 = 4608;
  var H3 = 1024;
  var LORA_R = 128;
  function dataDir() {
    const dir = path2.join(os.homedir(), ".ipm");
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (_) {
    }
    return dir;
  }
  function weightsFile() {
    return path2.join(dataDir(), ".completion.cache");
  }
  function randu(n, scale) {
    const a = new Float32Array(n);
    const s2 = scale * 2;
    for (let i = 0; i < n; i++) a[i] = (Math.random() - 0.5) * s2;
    return a;
  }
  function matmulRelu(input, W, bias, out) {
    const inLen = input.length;
    const outLen = out.length;
    if (bias) out.set(bias);
    else out.fill(0);
    for (let j = 0; j < inLen; j++) {
      const x = input[j];
      if (x === 0) continue;
      const base = j * outLen;
      for (let i = 0; i < outLen; i++) out[i] += x * W[base + i];
    }
    for (let i = 0; i < outLen; i++) if (out[i] < 0) out[i] = 0;
  }
  function matmul(input, W, bias, out) {
    const inLen = input.length;
    const outLen = out.length;
    if (bias) out.set(bias);
    else out.fill(0);
    for (let j = 0; j < inLen; j++) {
      const x = input[j];
      if (x === 0) continue;
      const base = j * outLen;
      for (let i = 0; i < outLen; i++) out[i] += x * W[base + i];
    }
  }
  var CompletionModel = class {
    constructor() {
      this.embed = new Float32Array(VOCAB * EMBED_DIM);
      this.W1 = new Float32Array(EMBED_DIM * H1);
      this.b1 = new Float32Array(H1);
      this.W2 = new Float32Array(H1 * H2);
      this.b2 = new Float32Array(H2);
      this.W3 = new Float32Array(H2 * H3);
      this.b3 = new Float32Array(H3);
      this.W4 = new Float32Array(H3 * VOCAB);
      this.b4 = new Float32Array(VOCAB);
      this.loraA = new Float32Array(H3 * LORA_R);
      this.loraB = new Float32Array(LORA_R * VOCAB);
      this._pool = new Float32Array(EMBED_DIM);
      this._h1 = new Float32Array(H1);
      this._h2 = new Float32Array(H2);
      this._h3 = new Float32Array(H3);
      this._mid = new Float32Array(LORA_R);
      this._logits = new Float32Array(VOCAB);
      this._probs = new Float32Array(VOCAB);
      this._gradOut = new Float32Array(VOCAB);
      this._gradMid = new Float32Array(LORA_R);
      this.step = 0;
      this._dirty = false;
      this._lastSaveAt = void 0;
    }
    _init() {
      this.embed.set(randu(this.embed.length, 0.08));
      this.W1.set(randu(this.W1.length, Math.sqrt(2 / EMBED_DIM)));
      this.W2.set(randu(this.W2.length, Math.sqrt(2 / H1)));
      this.W3.set(randu(this.W3.length, Math.sqrt(2 / H2)));
      this.W4.set(randu(this.W4.length, Math.sqrt(2 / H3)));
      this.loraA.set(randu(this.loraA.length, 0.01));
      this._dirty = true;
    }
    forward(ids) {
      const pool = this._pool;
      pool.fill(0);
      const n = ids.length;
      if (n === 0) return this._logits;
      for (let i = 0; i < n; i++) {
        const c = ids[i] % VOCAB;
        const base = c * EMBED_DIM;
        for (let j = 0; j < EMBED_DIM; j++) pool[j] += this.embed[base + j];
      }
      const inv = 1 / n;
      for (let j = 0; j < EMBED_DIM; j++) pool[j] *= inv;
      matmulRelu(pool, this.W1, this.b1, this._h1);
      matmulRelu(this._h1, this.W2, this.b2, this._h2);
      matmulRelu(this._h2, this.W3, this.b3, this._h3);
      matmul(this._h3, this.W4, this.b4, this._logits);
      const mid = this._mid;
      for (let i = 0; i < LORA_R; i++) {
        let s = 0;
        for (let j = 0; j < H3; j++) s += this._h3[j] * this.loraA[j * LORA_R + i];
        mid[i] = s;
      }
      for (let i = 0; i < VOCAB; i++) {
        let s = 0;
        for (let j = 0; j < LORA_R; j++) s += mid[j] * this.loraB[j * VOCAB + i];
        this._logits[i] += s;
      }
      return this._logits;
    }
    softmax(logits) {
      const p = this._probs;
      let max = -Infinity;
      for (let i = 0; i < logits.length; i++) if (logits[i] > max) max = logits[i];
      let sum = 0;
      for (let i = 0; i < logits.length; i++) {
        const e = Math.exp(logits[i] - max);
        p[i] = e;
        sum += e;
      }
      const inv = 1 / sum;
      for (let i = 0; i < logits.length; i++) p[i] *= inv;
      return p;
    }
    backwardTrain(ids, targetId, lr) {
      const h3 = this._h3;
      const mid = this._mid;
      const logits = this.forward(ids);
      const probs = this.softmax(logits);
      const gradOut = this._gradOut;
      for (let i = 0; i < VOCAB; i++) gradOut[i] = probs[i];
      gradOut[targetId] -= 1;
      const gradMid = this._gradMid;
      for (let k = 0; k < LORA_R; k++) {
        let s = 0;
        for (let i = 0; i < VOCAB; i++) s += gradOut[i] * this.loraB[k * VOCAB + i];
        gradMid[k] = s;
      }
      for (let k = 0; k < LORA_R; k++) {
        const mk = mid[k];
        const base = k * VOCAB;
        for (let i = 0; i < VOCAB; i++) {
          this.loraB[base + i] -= lr * mk * gradOut[i];
        }
      }
      for (let j = 0; j < H3; j++) {
        const hj = h3[j];
        const base = j * LORA_R;
        for (let k = 0; k < LORA_R; k++) {
          this.loraA[base + k] -= lr * hj * gradMid[k];
        }
      }
      this._dirty = true;
      return -Math.log(Math.max(probs[targetId], 1e-9));
    }
    encode(str) {
      const ids = [];
      for (const ch of String(str)) ids.push(ch.charCodeAt(0) % VOCAB);
      return ids;
    }
    predictNext(prefix) {
      const ids = this.encode(prefix);
      if (ids.length === 0) return null;
      const slice = ids.slice(-32);
      const logits = this.forward(slice);
      const probs = this.softmax(logits);
      let best = 0, bestP = 0;
      for (let i = 0; i < probs.length; i++) {
        if (probs[i] > bestP) {
          bestP = probs[i];
          best = i;
        }
      }
      if (bestP < 0.05) return null;
      return { char: String.fromCharCode(best), prob: bestP };
    }
    // 只训练最后 8 个位置，避免 128M 模型太慢
    trainOnString(str, lr) {
      const s = String(str);
      if (s.length < 2) return 0;
      lr = lr || 0.03;
      const maxPos = Math.min(s.length, 8);
      let n = 0;
      for (let i = 0; i < maxPos; i++) {
        const pos = s.length - maxPos + i;
        if (pos < 1) continue;
        const prefix = s.slice(0, pos);
        const target = s.charCodeAt(pos) % VOCAB;
        const ids = this.encode(prefix);
        this.backwardTrain(ids, target, lr);
        n++;
      }
      this.step += n;
      return n;
    }
    save(force) {
      if (!force && !this._dirty) return true;
      if (!force && this._lastSaveAt !== void 0 && this.step - this._lastSaveAt < 50) {
        return true;
      }
      this._lastSaveAt = this.step;
      const arrays = [
        this.embed,
        this.W1,
        this.b1,
        this.W2,
        this.b2,
        this.W3,
        this.b3,
        this.W4,
        this.b4,
        this.loraA,
        this.loraB
      ];
      let total = 0;
      for (const a of arrays) total += a.byteLength;
      const buf = Buffer.allocUnsafe(total);
      let off = 0;
      for (const a of arrays) {
        Buffer.from(a.buffer, a.byteOffset, a.byteLength).copy(buf, off);
        off += a.byteLength;
      }
      try {
        fs.writeFileSync(weightsFile(), buf);
        this._dirty = false;
        return true;
      } catch (_) {
        return false;
      }
    }
    load() {
      const f = weightsFile();
      if (!fs.existsSync(f)) return false;
      try {
        const arrays = [
          this.embed,
          this.W1,
          this.b1,
          this.W2,
          this.b2,
          this.W3,
          this.b3,
          this.W4,
          this.b4,
          this.loraA,
          this.loraB
        ];
        let expected = 0;
        for (const a of arrays) expected += a.byteLength;
        const st = fs.statSync(f);
        if (st.size !== expected) return false;
        const buf = fs.readFileSync(f);
        let off = 0;
        for (const a of arrays) {
          const len = a.byteLength;
          new Uint8Array(a.buffer, a.byteOffset, len).set(
            new Uint8Array(buf.buffer, buf.byteOffset + off, len)
          );
          off += len;
        }
        return true;
      } catch (_) {
        return false;
      }
    }
  };
  var _inst = null;
  function get() {
    if (!_inst) {
      _inst = new CompletionModel();
      if (!_inst.load()) {
        _inst._init();
        _inst.save(true);
      }
    }
    return _inst;
  }
  function train(cmd) {
    try {
      const m = get();
      m.trainOnString(cmd, 0.03);
      if (m._dirty) m.save(false);
    } catch (_) {
    }
  }
  function complete(prefix) {
    try {
      const m = get();
      let cur = String(prefix);
      let added = "";
      for (let i = 0; i < 8; i++) {
        const p = m.predictNext(cur);
        if (!p || !p.char) break;
        const c = p.char;
        if (!/[a-zA-Z0-9_\-\. ]/.test(c)) break;
        cur += c;
        added += c;
        if (c === " ") break;
      }
      return added;
    } catch (_) {
      return "";
    }
  }
  process.on("exit", function() {
    try {
      if (_inst && _inst._dirty) _inst.save(true);
    } catch (_) {
    }
  });
  module2.exports = { get, train, complete, weightsFile };
});
module.exports = runtime.requireModule("src/model.js");
