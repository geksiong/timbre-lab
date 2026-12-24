/**
 * Pure ES5/ES6 AudioWorkletProcessor script for custom multi-frame Wavetable Synthesis
 * with automatic band-limited mip-mapping, 2D cubic/linear morphing, 6 real-time phase warp modes,
 * and integrated sub-octave blend.
 */
export const WAVETABLE_WORKLET_CODE = `
// Band-limited tables already made, by checksum. Every note needs them, and making them takes a while.
const WAVETABLE_MIPS = new Map();

class WavetableSynthProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 220, minValue: 15, maxValue: 18000, automationRate: 'a-rate' },
      { name: 'detune', defaultValue: 0, minValue: -4800, maxValue: 4800, automationRate: 'a-rate' },
      { name: 'position', defaultValue: 0.25, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'posCv', defaultValue: 0, minValue: -1.5, maxValue: 1.5, automationRate: 'a-rate' },
      { name: 'warpMode', defaultValue: 0, minValue: 0, maxValue: 5, automationRate: 'k-rate' },
      { name: 'warpAmount', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'warpCv', defaultValue: 0, minValue: -1.5, maxValue: 1.5, automationRate: 'a-rate' },
      { name: 'subLevel', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' }
    ];
  }

  constructor(options) {
    super();
    this.tableSize = 256;
    this.phase = 0;
    this.subPhase = 0;
    this.stopped = false;
    this.numFrames = 1;
    // Mip bands: [full(128), 64, 32, 16, 8, 4] max harmonics
    this.mipHarmonicCaps = [128, 64, 32, 16, 8, 4];
    this.mipTables = [];

    // The table comes with the node: sent as a message it would arrive after the note has begun
    var given = options && options.processorOptions && options.processorOptions.frames;
    if (Array.isArray(given) && given.length > 0) {
      this.loadFrames(given);
    } else {
      var initFrame = new Float32Array(this.tableSize);
      var twoPi = 6.283185307179586;
      for (var i = 0; i < this.tableSize; i++) {
        initFrame[i] = Math.sin((i / this.tableSize) * twoPi);
      }
      this.loadFrames([initFrame]);
    }

    var self = this;
    this.port.onmessage = function(e) {
      var data = e.data;
      if (data === 'stop') {
        self.stopped = true;
      } else if (data && data.type === 'setTable' && Array.isArray(data.frames) && data.frames.length > 0) {
        self.loadFrames(data.frames);
      }
    };
  }

  loadFrames(rawFrames) {
    var count = Math.min(16, Math.max(1, rawFrames.length));
    var n = this.tableSize;
    var key = this.checksum(rawFrames, count);
    var known = WAVETABLE_MIPS.get(key);
    if (known) {
      this.numFrames = count;
      this.mipTables = known;
      return;
    }
    var twoPiOverN = 6.283185307179586 / n;
    var mipCount = this.mipHarmonicCaps.length;
    var nextMips = [];
    for (var m = 0; m < mipCount; m++) {
      nextMips.push([]);
    }

    for (var f = 0; f < count; f++) {
      var src = rawFrames[f];
      var base = new Float32Array(n);
      var srcLen = src && src.length ? src.length : 0;
      if (srcLen === n) {
        for (var i = 0; i < n; i++) {
          var v = Number(src[i]);
          base[i] = Number.isFinite(v) ? v : 0;
        }
      } else if (srcLen > 0) {
        for (var j = 0; j < n; j++) {
          var p = (j / n) * srcLen;
          var idx0 = Math.floor(p) % srcLen;
          var idx1 = (idx0 + 1) % srcLen;
          var frac = p - Math.floor(p);
          var v0 = Number(src[idx0]) || 0;
          var v1 = Number(src[idx1]) || 0;
          base[j] = v0 * (1 - frac) + v1 * frac;
        }
      }

      // Level 0: raw full-bandwidth cycle
      nextMips[0].push(base);

      // Precompute cosine/sine DFT coefficients up to 64 harmonics for alias-free upper octaves
      var maxK = 64;
      var cosC = new Float32Array(maxK + 1);
      var sinC = new Float32Array(maxK + 1);
      for (var k = 1; k <= maxK; k++) {
        var re = 0;
        var im = 0;
        for (var t = 0; t < n; t++) {
          var ang = twoPiOverN * k * t;
          var x = base[t];
          re += x * Math.cos(ang);
          im += x * Math.sin(ang);
        }
        cosC[k] = (2 / n) * re;
        sinC[k] = (2 / n) * im;
      }

      for (var ml = 1; ml < mipCount; ml++) {
        var cap = this.mipHarmonicCaps[ml];
        var mipBuf = new Float32Array(n);
        for (var s = 0; s < n; s++) {
          var acc = 0;
          for (var hk = 1; hk <= cap; hk++) {
            var a = twoPiOverN * hk * s;
            acc += cosC[hk] * Math.cos(a) + sinC[hk] * Math.sin(a);
          }
          mipBuf[s] = acc;
        }
        nextMips[ml].push(mipBuf);
      }
    }

    this.numFrames = count;
    this.mipTables = nextMips;
    // Forget the oldest: editing a table makes a new one with every change
    if (WAVETABLE_MIPS.size >= 48) WAVETABLE_MIPS.delete(WAVETABLE_MIPS.keys().next().value);
    WAVETABLE_MIPS.set(key, nextMips);
  }

  checksum(rawFrames, count) {
    var h1 = 0x811c9dc5;
    var h2 = 0x41c6ce57;
    for (var f = 0; f < count; f++) {
      var src = rawFrames[f];
      var len = src && src.length ? src.length : 0;
      h1 = Math.imul(h1 ^ len, 16777619);
      for (var i = 0; i < len; i++) {
        var v = Math.round((Number(src[i]) || 0) * 1e6) | 0;
        h1 = Math.imul(h1 ^ v, 16777619);
        h2 = Math.imul(h2 ^ v, 1597334677) ^ (h2 >>> 13);
      }
    }
    return count + ':' + (h1 >>> 0) + ':' + (h2 >>> 0);
  }

  safeClamp(v, min, max, fallback) {
    if (!Number.isFinite(v)) return fallback;
    return v < min ? min : v > max ? max : v;
  }

  readCubic(buf, phase) {
    var n = this.tableSize;
    var pos = phase * n;
    var i1 = Math.floor(pos) & (n - 1);
    var t = pos - Math.floor(pos);
    var i0 = (i1 - 1 + n) & (n - 1);
    var i2 = (i1 + 1) & (n - 1);
    var i3 = (i1 + 2) & (n - 1);
    var y0 = buf[i0];
    var y1 = buf[i1];
    var y2 = buf[i2];
    var y3 = buf[i3];
    var c0 = y1;
    var c1 = 0.5 * (y2 - y0);
    var c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    var c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * t + c2) * t + c1) * t + c0;
  }

  warpPhase(p, mode, amt) {
    if (mode === 0 || amt <= 0.001) return p;
    if (mode === 1) {
      // Asymmetric Bend
      var k = 0.15 + amt * 0.72;
      return p < k ? 0.5 * (p / k) : 0.5 + 0.5 * ((p - k) / (1 - k));
    }
    if (mode === 2) {
      // Hard Sync Sweep
      var ratio = 1 + amt * 5.0;
      var sp = p * ratio;
      return sp - Math.floor(sp);
    }
    if (mode === 3) {
      // Phase Squeeze (PWM)
      var sq = p * (1 + amt * 3.5);
      return sq < 1 ? sq : 0.999;
    }
    if (mode === 4) {
      // Spectral Phase Fold
      var folded = p * (1 + amt * 3.0);
      var seg = Math.floor(folded);
      var frac = folded - seg;
      return (seg & 1) === 0 ? frac : 1 - frac;
    }
    // Mode 5: PPG Step Quantize
    var steps = Math.max(4, Math.round(48 - amt * 42));
    return Math.floor(p * steps) / steps;
  }

  process(inputs, outputs, parameters) {
    if (this.stopped) return false;
    var output = outputs[0];
    if (!output || !output[0]) return true;
    var out = output[0];

    var freqArr = parameters.frequency;
    var detuneArr = parameters.detune;
    var posArr = parameters.position;
    var posCvArr = parameters.posCv;
    var warpMode = Math.round(this.safeClamp(parameters.warpMode[0], 0, 5, 0));
    var warpArr = parameters.warpAmount;
    var warpCvArr = parameters.warpCv;
    var subArr = parameters.subLevel;

    var nyquist = sampleRate * 0.44;
    var maxFrameIdx = Math.max(0, this.numFrames - 1);
    var twoPi = 6.283185307179586;

    if (!Number.isFinite(this.phase)) this.phase = 0;
    if (!Number.isFinite(this.subPhase)) this.subPhase = 0;

    for (var i = 0; i < out.length; i++) {
      var rawFreq = this.safeClamp(freqArr.length > 1 ? freqArr[i] : freqArr[0], 15, 18000, 220);
      var detune = this.safeClamp(detuneArr.length > 1 ? detuneArr[i] : detuneArr[0], -4800, 4800, 0);
      var freq = detune === 0 ? rawFreq : rawFreq * Math.pow(2, detune / 1200);
      if (freq > nyquist) freq = nyquist;
      if (freq < 12) freq = 12;

      this.phase += freq / sampleRate;
      if (this.phase >= 1) this.phase -= Math.floor(this.phase);
      this.subPhase += (freq * 0.5) / sampleRate;
      if (this.subPhase >= 1) this.subPhase -= Math.floor(this.subPhase);

      var basePos = this.safeClamp(posArr.length > 1 ? posArr[i] : posArr[0], 0, 1, 0.25);
      var posCv = this.safeClamp(posCvArr.length > 1 ? posCvArr[i] : posCvArr[0], -1.5, 1.5, 0);
      var wtPos = this.safeClamp(basePos + posCv * 0.5, 0, 1, 0.25);

      var baseWarp = this.safeClamp(warpArr.length > 1 ? warpArr[i] : warpArr[0], 0, 1, 0);
      var warpCv = this.safeClamp(warpCvArr.length > 1 ? warpCvArr[i] : warpCvArr[0], -1.5, 1.5, 0);
      var warpAmt = this.safeClamp(baseWarp + warpCv * 0.5, 0, 1, 0);

      var subLv = this.safeClamp(subArr.length > 1 ? subArr[i] : subArr[0], 0, 1, 0);

      // Choose Nyquist-safe band-limited mip level
      var maxAllowedH = nyquist / freq;
      var mipIdx = 5;
      if (maxAllowedH >= 96) mipIdx = 0;
      else if (maxAllowedH >= 64) mipIdx = 1;
      else if (maxAllowedH >= 32) mipIdx = 2;
      else if (maxAllowedH >= 16) mipIdx = 3;
      else if (maxAllowedH >= 8) mipIdx = 4;
      else mipIdx = 5;

      var frames = this.mipTables[mipIdx] || this.mipTables[0];
      var warpedPhase = this.warpPhase(this.phase, warpMode, warpAmt);

      var s = 0;
      if (maxFrameIdx === 0) {
        s = this.readCubic(frames[0], warpedPhase);
      } else {
        var scaled = wtPos * maxFrameIdx;
        var f0 = Math.floor(scaled);
        var f1 = f0 >= maxFrameIdx ? maxFrameIdx : f0 + 1;
        var fMix = scaled - f0;
        var v0 = this.readCubic(frames[f0], warpedPhase);
        var v1 = this.readCubic(frames[f1], warpedPhase);
        s = v0 * (1 - fMix) + v1 * fMix;
      }

      if (subLv > 0.005) {
        var subSig = Math.sin(this.subPhase * twoPi);
        s = s * (1 - subLv * 0.22) + subSig * subLv * 0.58;
      }

      out[i] = Number.isFinite(s) ? (s > 1.25 ? 1.25 : s < -1.25 ? -1.25 : s) : 0;
    }

    return true;
  }
}

registerProcessor('timbre-wavetable-processor', WavetableSynthProcessor);
`;
