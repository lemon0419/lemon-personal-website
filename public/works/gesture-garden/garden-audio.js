/* 花园环境音乐：纯 Web Audio 实时合成，不依赖任何音频文件
 * - 铺底：D 大调五声和声垫（I–vi–IV–V），慢起慢落 + 轻微失谐 + 缓慢颤音
 * - 旋律：五声音阶的风铃拨弦，随机间隔，带随机声像
 * - 互动：落笔种子声、收笔绽放的三连音、切换元素的轻点
 * 由于浏览器自动播放限制，必须由用户手势（点击/拖动）触发 start()。
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'garden-sound';
  var SCALE = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83]; // D4 E4 F#4 A4 B4 D5 E5 F#5 A5 B5
  var CHORDS = [
    [50, 57, 64, 66], // Dmaj9 : D3 A3 E4 F#4
    [47, 54, 62, 66], // Bm7   : B2 F#3 D4 F#4
    [43, 50, 59, 62], // Gmaj9 : G2 D3 B3 D4
    [45, 52, 57, 64]  // Asus4 : A2 E3 A3 E4（开放式，留白给旋律）
  ];
  var CHORD_SECONDS = 9;
  var LOOKAHEAD = 1.6;
  var MASTER_LEVEL = 0.78;

  var A = {
    ctx: null,
    master: null,
    bus: null,
    enabled: true,
    running: false,
    built: false,
    armed: false,
    timer: 0,
    nextChord: 0,
    nextNote: 0,
    chordIndex: 0,
    lastNote: -1,
    melodyPos: 3
  };

  try {
    if (localStorage.getItem(STORAGE_KEY) === 'off') A.enabled = false;
  } catch (e) { /* 隐私模式下忽略 */ }

  function midiToFreq(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  // 程序化生成混响脉冲：高频衰减更快，听感更柔，不刺耳
  function makeImpulse(ctx, seconds, decay) {
    var rate = ctx.sampleRate;
    var len = Math.max(1, Math.floor(rate * seconds));
    var buffer = ctx.createBuffer(2, len, rate);
    for (var ch = 0; ch < 2; ch++) {
      var data = buffer.getChannelData(ch);
      var lp = 0;
      for (var i = 0; i < len; i++) {
        var t = i / len;
        var noise = Math.random() * 2 - 1;
        lp = lp * 0.74 + noise * 0.26;
        data[i] = lp * Math.pow(1 - t, decay);
      }
    }
    return buffer;
  }

  function build() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    var ctx;
    try { ctx = new Ctx(); } catch (e) { return false; }

    var master = ctx.createGain();
    master.gain.value = 0.0001;

    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 26;
    comp.ratio.value = 2.4;
    comp.attack.value = 0.02;
    comp.release.value = 0.45;

    var bus = ctx.createGain();
    bus.gain.value = 0.85;
    bus.connect(master);

    var convolver = ctx.createConvolver();
    convolver.buffer = makeImpulse(ctx, 3.4, 2.6);
    var wet = ctx.createGain();
    wet.gain.value = 0.55;
    bus.connect(convolver);
    convolver.connect(wet);
    wet.connect(master);

    master.connect(comp);
    comp.connect(ctx.destination);

    A.ctx = ctx;
    A.master = master;
    A.bus = bus;
    A.built = true;
    return true;
  }

  function padVoice(midi, when, duration, level, seed) {
    var ctx = A.ctx;
    var freq = midiToFreq(midi);

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(level, when + duration * 0.42);
    gain.gain.setValueAtTime(level, when + duration * 0.62);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);

    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.35;
    filter.frequency.setValueAtTime(620, when);
    filter.frequency.linearRampToValueAtTime(1450, when + duration * 0.5);
    filter.frequency.linearRampToValueAtTime(680, when + duration);

    var osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.value = freq;

    var osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = freq;
    osc2.detune.value = seed % 2 ? -6 : 7; // 轻微失谐，产生柔和的合唱感

    var osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.32;
    osc2.connect(osc2Gain);
    osc2Gain.connect(gain);
    osc1.connect(gain);
    gain.connect(filter);
    filter.connect(A.bus);

    // 极慢的颤音，让长音不死板
    var lfo = ctx.createOscillator();
    lfo.frequency.value = 0.06 + (seed % 5) * 0.014;
    var lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 5;
    lfo.connect(lfoDepth);
    lfoDepth.connect(osc1.detune);
    lfoDepth.connect(osc2.detune);

    var stopAt = when + duration + 0.2;
    osc1.start(when);
    osc2.start(when);
    lfo.start(when);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    lfo.stop(stopAt);
    osc1.onended = function () {
      try { gain.disconnect(); filter.disconnect(); } catch (e) {}
    };
  }

  function bellVoice(midi, when, level, duration, pan) {
    var ctx = A.ctx;
    var freq = midiToFreq(midi);

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(level, when + 0.014);
    gain.gain.exponentialRampToValueAtTime(level * 0.26, when + 0.46);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);

    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 4600;
    filter.Q.value = 0.2;

    var fundamental = ctx.createOscillator();
    fundamental.type = 'sine';
    fundamental.frequency.value = freq;

    var shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.value = freq * 2.004;

    var shimmerGain = ctx.createGain();
    shimmerGain.gain.setValueAtTime(level * 0.2, when);
    shimmerGain.gain.exponentialRampToValueAtTime(0.0001, when + duration * 0.55);

    fundamental.connect(gain);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(gain);
    gain.connect(filter);

    var out = filter;
    if (ctx.createStereoPanner) {
      var panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.85, Math.min(0.85, pan || 0));
      filter.connect(panner);
      out = panner;
    }
    out.connect(A.bus);

    fundamental.start(when);
    shimmer.start(when);
    fundamental.stop(when + duration + 0.1);
    shimmer.stop(when + duration + 0.1);
    fundamental.onended = function () {
      try { gain.disconnect(); filter.disconnect(); } catch (e) {}
    };
  }

  function scheduleChord(when) {
    var chord = CHORDS[A.chordIndex % CHORDS.length];
    var dur = CHORD_SECONDS + 2.6;
    for (var i = 0; i < chord.length; i++) {
      padVoice(chord[i], when + i * 0.07, dur, 0.058, i + A.chordIndex);
    }
    // 低八度根音，给一层温暖的地基
    padVoice(chord[0] - 12, when, dur + 0.2, 0.06, 0);
  }

  function scheduleNote(when) {
    // 旋律用音阶内的级进 + 偶尔跳进，形成起伏的句子，而不是纯随机的音点
    var steps = [-2, -1, -1, 0, 1, 1, 2];
    A.melodyPos = A.melodyPos + steps[Math.floor(Math.random() * steps.length)];
    if (Math.random() < 0.14) A.melodyPos += Math.random() < 0.5 ? -3 : 3;
    A.melodyPos = Math.max(0, Math.min(SCALE.length - 1, A.melodyPos));
    A.lastNote = A.melodyPos;

    var level = 0.062 + Math.random() * 0.03;
    bellVoice(SCALE[A.melodyPos], when, level, 2.6, (Math.random() * 2 - 1) * 0.6);
    // 偶尔补一个高八度的轻点，像星光落在叶尖
    if (Math.random() < 0.24) {
      bellVoice(SCALE[A.melodyPos] + 12, when + 0.16 + Math.random() * 0.22,
        level * 0.4, 1.8, (Math.random() * 2 - 1) * 0.8);
    }
  }

  function tick() {
    if (!A.running || !A.ctx) return;
    var now = A.ctx.currentTime;
    // 若时钟被挂起过，先把指针拨回当前，避免一次性堆叠大量音符
    if (A.nextChord < now - 0.5) A.nextChord = now + 0.2;
    if (A.nextNote < now - 0.5) A.nextNote = now + 1.1;

    var guard = 0;
    while (A.nextChord < now + LOOKAHEAD && guard++ < 8) {
      scheduleChord(A.nextChord);
      A.nextChord += CHORD_SECONDS;
      A.chordIndex++;
    }
    guard = 0;
    while (A.nextNote < now + LOOKAHEAD && guard++ < 12) {
      scheduleNote(A.nextNote);
      // 偶尔留一个长一些的呼吸，句子才不像节拍器
      var gap = 1.5 + Math.random() * 2.6;
      if (Math.random() < 0.18) gap += 2.2 + Math.random() * 1.8;
      A.nextNote += gap;
    }
  }

  function fadeMaster(target, seconds) {
    if (!A.ctx || !A.master) return;
    var now = A.ctx.currentTime;
    var g = A.master.gain;
    try {
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(Math.max(0.0001, target), now + seconds);
    } catch (e) {
      g.value = target;
    }
  }

  // 部分浏览器（尤其刚拿到音频设备时）会先把上下文挂起，等下一次手势才放行
  function armResume() {
    if (A.armed) return;
    A.armed = true;
    var kick = function () {
      if (A.enabled && A.ctx && A.ctx.state === 'suspended') {
        A.ctx.resume().catch(function () {});
      }
    };
    window.addEventListener('pointerdown', kick, true);
    window.addEventListener('keydown', kick, true);
    window.addEventListener('touchstart', kick, { capture: true, passive: true });
  }

  function start() {
    if (!A.enabled) return;
    if (!A.built && !build()) return;
    var ctx = A.ctx;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(function () {});
    }
    armResume();
    var now = ctx.currentTime;
    if (!A.running) {
      A.running = true;
      A.nextChord = now + 0.25;
      A.nextNote = now + 1.4;
    }
    if (!A.timer) A.timer = setInterval(tick, 320);
    fadeMaster(MASTER_LEVEL, 2.8);
    tick();
  }

  function halt() {
    A.running = false;
    if (A.timer) {
      clearInterval(A.timer);
      A.timer = 0;
    }
    fadeMaster(0.0001, 0.7);
  }

  function setEnabled(on) {
    A.enabled = !!on;
    try { localStorage.setItem(STORAGE_KEY, A.enabled ? 'on' : 'off'); } catch (e) {}
    if (!A.enabled) halt();
  }

  function isEnabled() {
    return A.enabled;
  }

  function isRunning() {
    return !!(A.running && A.ctx && A.ctx.state === 'running');
  }

  // 落笔：一声很轻的低音，像种子落进土里
  function seed() {
    if (!A.enabled || !A.running || !A.ctx) return;
    try {
      bellVoice(SCALE[0] - 12, A.ctx.currentTime + 0.02, 0.038, 1.4, 0);
    } catch (e) {}
  }

  // 收笔绽放：三音上行，随时间轻轻散开
  function bloom() {
    if (!A.enabled || !A.running || !A.ctx) return;
    try {
      var now = A.ctx.currentTime + 0.03;
      var base = 3 + Math.floor(Math.random() * 3); // 从 A4 附近起
      var steps = [0, 2, 4];
      for (var i = 0; i < steps.length; i++) {
        var note = SCALE[Math.min(SCALE.length - 1, base + steps[i])];
        bellVoice(note, now + i * 0.115, 0.062 - i * 0.008, 2.2,
          (Math.random() * 2 - 1) * 0.5);
      }
    } catch (e) {}
  }

  // 切换元素：一声很轻的高音点，不抢旋律
  function ping() {
    if (!A.enabled || !A.running || !A.ctx) return;
    try {
      var now = A.ctx.currentTime + 0.01;
      bellVoice(SCALE[6 + Math.floor(Math.random() * 3)], now, 0.03, 1.1, 0.15);
    } catch (e) {}
  }

  // 页面切到后台时停下，回来再接着放，避免时钟错位
  document.addEventListener('visibilitychange', function () {
    if (!A.built || !A.enabled) return;
    if (document.hidden) {
      halt();
    } else if (A.enabled) {
      start();
    }
  });

  window.GardenAudio = {
    start: start,
    halt: halt,
    setEnabled: setEnabled,
    isEnabled: isEnabled,
    isRunning: isRunning,
    seed: seed,
    bloom: bloom,
    ping: ping,
    _state: A
  };
})();
