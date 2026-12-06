/* ============================================================
   EMBERFALL v2 — audio: sfx + procedural ambient music
   ============================================================ */
EF.Sfx = (() => {
  const U = EF.Util;

  const st = {
    on: true,
    volume: 0.7,
    ac: null,
    master: null,
    musicTimer: 0,
    chordIdx: 0,
  };

  function ensure() {
    if (st.ac) {
      if (st.ac.state === 'suspended') st.ac.resume();
      return true;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      st.ac = new AC();
      st.master = st.ac.createGain();
      st.master.gain.value = st.volume;
      st.master.connect(st.ac.destination);
      return true;
    } catch (e) {
      st.ac = null;
      return false;
    }
  }

  function setVolume(v) {
    st.volume = v;
    if (st.master) st.master.gain.value = v;
  }

  function blip(freq, dur, type, vol, slide) {
    if (!st.on || !ensure()) return;
    const t = st.ac.currentTime;
    const o = st.ac.createOscillator();
    const g = st.ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    g.gain.setValueAtTime((vol || 0.12) * 0.9, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(st.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  function noiseBurst(dur, vol, freq) {
    if (!st.on || !ensure()) return;
    const t = st.ac.currentTime;
    const len = Math.floor(st.ac.sampleRate * dur);
    const buf = st.ac.createBuffer(1, len, st.ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = st.ac.createBufferSource();
    src.buffer = buf;
    const f = st.ac.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq || 800;
    const g = st.ac.createGain();
    g.gain.value = vol || 0.1;
    src.connect(f).connect(g).connect(st.master);
    src.start(t);
  }

  const S = {
    state: st,
    ensure,
    setVolume,

    click()  { blip(520, 0.07, 'triangle', 0.09); },
    chop()   { blip(170, 0.09, 'square', 0.10, 85); noiseBurst(0.06, 0.05, 500); },
    mine()   { blip(240, 0.08, 'square', 0.10, 160); noiseBurst(0.05, 0.06, 2200); },
    hit()    { blip(300, 0.13, 'sawtooth', 0.12, 70); },
    hurt()   { blip(140, 0.24, 'sawtooth', 0.15, 55); },
    pickup() { blip(660, 0.09, 'sine', 0.09, 880); },
    eat()    { blip(440, 0.12, 'sine', 0.10, 300); },
    drink()  { blip(500, 0.18, 'sine', 0.08, 700); },
    craft()  { blip(320, 0.09, 'triangle', 0.11, 500); setTimeout(() => blip(480, 0.11, 'triangle', 0.11, 640), 80); },
    build()  { blip(200, 0.12, 'square', 0.10, 320); setTimeout(() => blip(300, 0.12, 'square', 0.09, 420), 110); },
    bow()    { blip(700, 0.12, 'sine', 0.09, 180); },
    zspawn() { blip(90, 0.5, 'sawtooth', 0.07, 60); },
    night()  { blip(70, 1.1, 'sine', 0.10, 45); },
    day()    { blip(440, 0.35, 'sine', 0.10, 880); },
    die()    { blip(220, 0.9, 'sawtooth', 0.17, 40); },
    levelup(){ [440, 554, 659, 880].forEach((f, i) => setTimeout(() => blip(f, 0.22, 'triangle', 0.12), i * 110)); },
    quest()  { [523, 659, 784].forEach((f, i) => setTimeout(() => blip(f, 0.25, 'sine', 0.11), i * 130)); },
    achieve(){ [659, 880, 1047].forEach((f, i) => setTimeout(() => blip(f, 0.3, 'triangle', 0.11), i * 140)); },
    boss()   { blip(55, 1.6, 'sawtooth', 0.16, 40); setTimeout(() => blip(65, 1.4, 'square', 0.1, 45), 300); },
    wolf()   { blip(340, 0.35, 'sawtooth', 0.08, 200); },
    spit()   { blip(220, 0.2, 'sawtooth', 0.08, 90); },
    step()   { noiseBurst(0.03, 0.02, 300); },

    /* --- ambient music: slow chords, day major / night minor --- */
    updateMusic(dt, phase) {
      if (!st.on || !ensure()) return;
      st.musicTimer -= dt;
      if (st.musicTimer > 0) return;
      st.musicTimer = phase === 'day' ? 7.5 : 10.5;

      const dayChords = [
        [220.0, 277.2, 329.6],
        [196.0, 246.9, 293.7],
        [174.6, 220.0, 261.6],
        [164.8, 207.7, 246.9],
      ];
      const nightChords = [
        [110.0, 130.8, 164.8],
        [98.0, 116.5, 146.8],
        [87.3, 110.0, 130.8],
        [92.5, 110.0, 138.6],
      ];
      const chord = (phase === 'day' ? dayChords : nightChords)[st.chordIdx % 4];
      st.chordIdx++;

      const t = st.ac.currentTime;
      const dur = phase === 'day' ? 6.5 : 9.5;
      const vol = phase === 'day' ? 0.028 : 0.035;

      chord.forEach((freq, i) => {
        const o = st.ac.createOscillator();
        const g = st.ac.createGain();
        o.type = i === 0 ? 'sine' : 'triangle';
        o.frequency.value = freq * (1 + U.rand(-0.001, 0.001));
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(vol, t + 2.2);
        g.gain.linearRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(st.master);
        o.start(t);
        o.stop(t + dur + 0.1);
      });
    },
  };

  return S;
})();
