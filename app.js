/* ─────────────────────────────────────────────────────────────
   Music Key Identifier — Camelot Wheel
   Uses Web Audio API + Krumhansl–Schmuckler key profiles
   ───────────────────────────────────────────────────────────── */

// ── Camelot Wheel Data ──────────────────────────────────────

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// Camelot position for each root (index 0=C … 11=B), [major, minor]
const CAMELOT = [
  ['8B', '5A'],  // C
  ['3B', '12A'], // C#/Db
  ['10B', '7A'], // D
  ['5B', '2A'],  // Eb
  ['12B', '9A'], // E
  ['7B', '4A'],  // F
  ['2B', '11A'], // F#/Gb
  ['9B', '6A'],  // G
  ['4B', '1A'],  // Ab
  ['11B', '8A'], // A
  ['6B', '3A'],  // Bb
  ['1B', '10A'], // B
];

// Flat representation: 24 entries, index 0–11 = major keys, 12–23 = minor keys
// Each entry: { position, number, letter, root, isMinor, keyName }
function buildKeyMap() {
  const keys = [];
  for (let root = 0; root < 12; root++) {
    const [maj, min] = CAMELOT[root];
    keys.push({
      position: maj,
      number: parseInt(maj),
      letter: 'B',
      root,
      isMinor: false,
      keyName: NOTE_NAMES[root] + ' major',
    });
    keys.push({
      position: min,
      number: parseInt(min),
      letter: 'A',
      root,
      isMinor: true,
      keyName: NOTE_NAMES[root] + ' minor',
    });
  }
  return keys;
}

const KEY_MAP = buildKeyMap();

// Sorted by Camelot number+letter for wheel rendering
function getWheelSlots() {
  // Slots: positions 1–12, each with an inner (A/minor) and outer (B/major) segment
  const slots = Array.from({ length: 12 }, (_, i) => ({ number: i + 1, inner: null, outer: null }));
  for (const k of KEY_MAP) {
    const slot = slots[k.number - 1];
    if (k.letter === 'A') slot.inner = k;
    else slot.outer = k;
  }
  return slots;
}

const WHEEL_SLOTS = getWheelSlots();

// Hue for each Camelot number (1–12)
function slotHue(number) {
  // 1 = red (0°), going through the spectrum
  return ((number - 1) * 30) % 360;
}

// ── Krumhansl–Schmuckler Profiles ──────────────────────────

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function profileMean(p) { return p.reduce((s, v) => s + v, 0) / p.length; }

const MAJOR_MEAN = profileMean(MAJOR_PROFILE);
const MINOR_MEAN = profileMean(MINOR_PROFILE);

function pearsonCorrelation(chroma, profile, profileMean, offset) {
  const n = 12;
  let sumC = 0;
  for (let i = 0; i < n; i++) sumC += chroma[(i + offset) % n];
  const chromaMean = sumC / n;

  let num = 0, den1 = 0, den2 = 0;
  for (let i = 0; i < n; i++) {
    const cv = chroma[(i + offset) % n] - chromaMean;
    const pv = profile[i] - profileMean;
    num  += cv * pv;
    den1 += cv * cv;
    den2 += pv * pv;
  }
  const den = Math.sqrt(den1 * den2);
  return den < 1e-10 ? 0 : num / den;
}

function detectKeyFromChroma(chroma) {
  let bestCorr = -Infinity;
  let bestRoot = 0;
  let bestMinor = false;

  for (let root = 0; root < 12; root++) {
    const majCorr = pearsonCorrelation(chroma, MAJOR_PROFILE, MAJOR_MEAN, root);
    const minCorr = pearsonCorrelation(chroma, MINOR_PROFILE, MINOR_MEAN, root);

    if (majCorr > bestCorr) { bestCorr = majCorr; bestRoot = root; bestMinor = false; }
    if (minCorr > bestCorr) { bestCorr = minCorr; bestRoot = root; bestMinor = true; }
  }

  // Confidence: normalize correlation (−1…1) to 0…100%
  const confidence = Math.max(0, Math.min(1, (bestCorr + 1) / 2));

  const entry = KEY_MAP.find(k => k.root === bestRoot && k.isMinor === bestMinor);
  return { entry, confidence, correlation: bestCorr };
}

// ── Chromagram Computation ──────────────────────────────────

function computeChromagram(freqData, sampleRate, fftSize) {
  const chroma = new Float32Array(12);
  const numBins = freqData.length;
  const nyquist = sampleRate / 2;
  const binHz = nyquist / numBins;

  for (let bin = 1; bin < numBins; bin++) {
    const freq = bin * binHz;
    if (freq < 27.5 || freq > 4200) continue; // A0 to ~C8

    // Convert dB to linear magnitude
    const magnitude = Math.pow(10, freqData[bin] / 20);

    // Map frequency → MIDI note number → pitch class
    const midi = 12 * Math.log2(freq / 440) + 69;
    const pitchClass = ((Math.round(midi) % 12) + 12) % 12;
    chroma[pitchClass] += magnitude;
  }

  return chroma;
}

// ── Compatible Keys ─────────────────────────────────────────

function getCompatibleKeys(entry) {
  const num = entry.number;
  const compat = [];

  const relations = [
    { delta: 0,  sameLetter: true,  label: 'relative' },
    { delta: 0,  sameLetter: false, label: 'same key' },
    { delta: +1, sameLetter: false, label: '+1 energy' },
    { delta: -1, sameLetter: false, label: '−1 energy' },
    { delta: +1, sameLetter: true,  label: '+1 relative' },
    { delta: -1, sameLetter: true,  label: '−1 relative' },
  ];

  for (const rel of relations) {
    const targetNum = ((num - 1 + rel.delta + 12) % 12) + 1;
    const targetLetter = rel.sameLetter
      ? (entry.letter === 'A' ? 'B' : 'A')
      : entry.letter;

    const found = KEY_MAP.find(k => k.number === targetNum && k.letter === targetLetter);
    if (found && found.position !== entry.position) {
      compat.push({ key: found, label: rel.label });
    }
  }

  // Remove duplicates
  const seen = new Set();
  return compat.filter(c => {
    if (seen.has(c.key.position)) return false;
    seen.add(c.key.position);
    return true;
  });
}

// ── SVG Wheel Rendering ─────────────────────────────────────

const SVG_NS = 'http://www.w3.org/2000/svg';
const CX = 0, CY = 0;
const R_OUTER_MAX = 152;
const R_OUTER_MIN = 108;
const R_INNER_MAX = 105;
const R_INNER_MIN = 62;
const R_CENTER   = 58;
const GAP_DEG    = 1.5;

function polarToXY(angleDeg, r) {
  const rad = (angleDeg - 90) * Math.PI / 180;
  return [CX + r * Math.cos(rad), CY + r * Math.sin(rad)];
}

function arcPath(startAngle, endAngle, rInner, rOuter) {
  const [x1, y1] = polarToXY(startAngle, rOuter);
  const [x2, y2] = polarToXY(endAngle,   rOuter);
  const [x3, y3] = polarToXY(endAngle,   rInner);
  const [x4, y4] = polarToXY(startAngle, rInner);
  const large = endAngle - startAngle > 180 ? 1 : 0;
  return [
    `M ${x1} ${y1}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${x2} ${y2}`,
    `L ${x3} ${y3}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${x4} ${y4}`,
    'Z'
  ].join(' ');
}

function textAnchorAngle(angleDeg) {
  // angle in [0,360) from top, clockwise
  const a = ((angleDeg % 360) + 360) % 360;
  const [tx, ty] = polarToXY(angleDeg, 1);
  return [tx, ty];
}

function buildWheel() {
  const svg = document.getElementById('camelot-wheel');
  svg.innerHTML = '';

  // Center circle background
  const center = document.createElementNS(SVG_NS, 'circle');
  center.setAttribute('cx', CX); center.setAttribute('cy', CY);
  center.setAttribute('r', R_CENTER);
  center.setAttribute('class', 'wheel-center-circle');
  svg.appendChild(center);

  for (let i = 0; i < 12; i++) {
    const slot = WHEEL_SLOTS[i];
    const centerAngle = i * 30; // degrees from top, clockwise
    const startAngle  = centerAngle - 15 + GAP_DEG / 2;
    const endAngle    = centerAngle + 15 - GAP_DEG / 2;
    const midAngle    = centerAngle;
    const hue         = slotHue(slot.number);

    // ── Outer segment (B/major) ──────────────────────────────
    const outerPath = document.createElementNS(SVG_NS, 'path');
    outerPath.setAttribute('d', arcPath(startAngle, endAngle, R_OUTER_MIN, R_OUTER_MAX));
    outerPath.setAttribute('fill', `hsl(${hue}, 60%, 42%)`);
    outerPath.setAttribute('class', 'seg-outer');
    outerPath.setAttribute('data-position', slot.outer?.position ?? '');
    outerPath.dataset.position = slot.outer?.position ?? '';
    svg.appendChild(outerPath);

    // Outer text
    const outerMidR = (R_OUTER_MIN + R_OUTER_MAX) / 2;
    const [otx, oty] = polarToXY(midAngle, outerMidR);
    const outerG = document.createElementNS(SVG_NS, 'g');
    outerG.setAttribute('transform', `translate(${otx},${oty}) rotate(${midAngle})`);

    const outerPos = document.createElementNS(SVG_NS, 'text');
    outerPos.setAttribute('class', 'seg-text seg-text-pos');
    outerPos.setAttribute('y', '-4');
    outerPos.textContent = slot.number + 'B';
    outerG.appendChild(outerPos);

    const outerKey = document.createElementNS(SVG_NS, 'text');
    outerKey.setAttribute('class', 'seg-text seg-text-key');
    outerKey.setAttribute('y', '5');
    outerKey.textContent = slot.outer ? NOTE_NAMES[slot.outer.root] : '';
    outerG.appendChild(outerKey);
    svg.appendChild(outerG);

    // ── Inner segment (A/minor) ──────────────────────────────
    const innerPath = document.createElementNS(SVG_NS, 'path');
    innerPath.setAttribute('d', arcPath(startAngle, endAngle, R_INNER_MIN, R_INNER_MAX));
    innerPath.setAttribute('fill', `hsl(${hue}, 55%, 30%)`);
    innerPath.setAttribute('class', 'seg-inner');
    innerPath.dataset.position = slot.inner?.position ?? '';
    svg.appendChild(innerPath);

    // Inner text
    const innerMidR = (R_INNER_MIN + R_INNER_MAX) / 2;
    const [itx, ity] = polarToXY(midAngle, innerMidR);
    const innerG = document.createElementNS(SVG_NS, 'g');
    innerG.setAttribute('transform', `translate(${itx},${ity}) rotate(${midAngle})`);

    const innerPos = document.createElementNS(SVG_NS, 'text');
    innerPos.setAttribute('class', 'seg-text seg-text-pos');
    innerPos.setAttribute('y', '-4');
    innerPos.textContent = slot.number + 'A';
    innerG.appendChild(innerPos);

    const innerKey = document.createElementNS(SVG_NS, 'text');
    innerKey.setAttribute('class', 'seg-text seg-text-key');
    innerKey.setAttribute('y', '5');
    innerKey.textContent = slot.inner ? NOTE_NAMES[slot.inner.root] : '';
    innerG.appendChild(innerKey);
    svg.appendChild(innerG);
  }
}

// ── UI Updates ──────────────────────────────────────────────

function hslColor(hue, s, l) { return `hsl(${hue}, ${s}%, ${l}%)`; }

let currentHighlighted = null;

function highlightWheelSegment(position) {
  // Remove previous highlight
  document.querySelectorAll('.seg-outer.highlighted, .seg-inner.highlighted').forEach(el => {
    el.classList.remove('highlighted');
  });

  if (!position) {
    currentHighlighted = null;
    return;
  }

  currentHighlighted = position;
  document.querySelectorAll(`[data-position="${position}"]`).forEach(el => {
    el.classList.add('highlighted');
  });
}

function updateKeyDisplay(entry, confidence) {
  const hue = slotHue(entry.number);
  const color = hslColor(hue, 80, 65);
  const bg    = hslColor(hue, 50, 18);
  const glow  = hslColor(hue, 70, 50);

  // Badge
  const badge = document.getElementById('camelot-badge');
  badge.classList.add('active');
  badge.style.setProperty('--badge-color', color);
  badge.style.setProperty('--badge-bg', bg);
  badge.style.setProperty('--badge-glow', glow + '60');
  document.getElementById('camelot-number').textContent = entry.number;
  document.getElementById('camelot-letter').textContent = entry.letter;

  // Key name
  document.getElementById('key-name').textContent = NOTE_NAMES[entry.root];
  document.getElementById('key-type').textContent = entry.isMinor ? 'minor' : 'major';

  // Center label
  document.getElementById('center-position').textContent = entry.position;
  document.getElementById('center-position').style.color = color;

  // Confidence bar
  const pct = Math.round(confidence * 100);
  document.getElementById('confidence-fill').style.width = pct + '%';
  document.getElementById('confidence-fill').style.background =
    `linear-gradient(90deg, ${hslColor(hue, 70, 45)}, ${hslColor(hue, 80, 60)})`;
  document.getElementById('conf-value').textContent = pct + '%';

  // Highlight wheel
  highlightWheelSegment(entry.position);
}

function updateCompatibleKeys(entry) {
  const grid = document.getElementById('compat-grid');
  grid.innerHTML = '';

  const compat = getCompatibleKeys(entry);

  // Add current key first
  const selfChip = makeChip(entry, 'current key', true);
  grid.appendChild(selfChip);

  for (const { key, label } of compat) {
    grid.appendChild(makeChip(key, label, false));
  }
}

function makeChip(key, label, isSelf) {
  const hue = slotHue(key.number);
  const chip = document.createElement('div');
  chip.className = 'compat-chip' + (isSelf ? ' same-key' : '');
  if (isSelf) {
    chip.style.setProperty('--badge-color', hslColor(hue, 80, 65));
    chip.style.setProperty('--badge-bg', hslColor(hue, 50, 18));
  }

  const pos = document.createElement('div');
  pos.className = 'chip-pos';
  pos.style.color = hslColor(hue, 75, 65);
  pos.textContent = key.position;

  const kname = document.createElement('div');
  kname.className = 'chip-key';
  kname.textContent = NOTE_NAMES[key.root] + (key.isMinor ? 'm' : '');

  const rel = document.createElement('div');
  rel.className = 'chip-rel';
  rel.textContent = label;

  chip.append(pos, kname, rel);
  return chip;
}

// ── Audio Engine ────────────────────────────────────────────

let audioCtx = null;
let analyser = null;
let sourceNode = null;
let mediaStream = null;
let animFrame = null;
let isListening = false;

// Rolling chromagram accumulator for stability
const ACCUMULATOR_FRAMES = 20;
let chromaHistory = [];

function resetAccumulator() {
  chromaHistory = [];
}

function accumulatedChroma(newChroma) {
  chromaHistory.push(newChroma);
  if (chromaHistory.length > ACCUMULATOR_FRAMES) chromaHistory.shift();

  const acc = new Float32Array(12);
  for (const c of chromaHistory) {
    for (let i = 0; i < 12; i++) acc[i] += c[i];
  }
  return acc;
}

async function startListening() {
  try {
    setStatus('Requesting microphone…', 'idle');

    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });

    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = 0.6;

    sourceNode = audioCtx.createMediaStreamSource(mediaStream);
    sourceNode.connect(analyser);

    isListening = true;
    resetAccumulator();
    setListeningUI(true);
    setStatus('Listening…', 'active');
    scheduleAnalysis();
  } catch (err) {
    console.error('Mic error:', err);
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      setStatus('Microphone access denied', 'error');
    } else if (err.name === 'NotFoundError') {
      setStatus('No microphone found', 'error');
    } else {
      setStatus('Could not access microphone', 'error');
    }
    isListening = false;
    setListeningUI(false);
  }
}

function stopListening() {
  isListening = false;
  if (animFrame) { cancelAnimationFrame(animFrame); animFrame = null; }
  if (sourceNode) { sourceNode.disconnect(); sourceNode = null; }
  if (mediaStream) { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
  if (audioCtx) { audioCtx.close(); audioCtx = null; }
  analyser = null;
  resetAccumulator();
  setListeningUI(false);
  setStatus('Stopped', 'idle');
}

function scheduleAnalysis() {
  if (!isListening) return;
  animFrame = requestAnimationFrame(analyzeFrame);
}

const freqDataBuf = new Float32Array(4096);

function analyzeFrame() {
  if (!isListening || !analyser) return;

  analyser.getFloatFrequencyData(freqDataBuf);

  // Skip if audio is silent (all -Inf or very low)
  const maxdB = Math.max(...freqDataBuf.slice(1, 100));
  if (maxdB < -90) {
    scheduleAnalysis();
    return;
  }

  const chroma = computeChromagram(freqDataBuf, audioCtx.sampleRate, analyser.fftSize);
  const avgChroma = accumulatedChroma(chroma);

  // Only update if we have enough history
  if (chromaHistory.length >= 5) {
    const { entry, confidence } = detectKeyFromChroma(avgChroma);
    if (entry && confidence > 0.05) {
      updateKeyDisplay(entry, confidence);
      updateCompatibleKeys(entry);
    }
  }

  scheduleAnalysis();
}

// ── UI Helpers ──────────────────────────────────────────────

function setStatus(msg, state) {
  document.getElementById('status-text').textContent = msg;
  const dot = document.getElementById('status-dot');
  dot.className = 'status-dot';
  if (state === 'active') dot.classList.add('active');
  if (state === 'error')  dot.classList.add('error');
}

function setListeningUI(listening) {
  const btn   = document.getElementById('listen-btn');
  const label = document.getElementById('btn-label');
  const icon  = document.getElementById('btn-icon');

  if (listening) {
    btn.classList.add('listening');
    label.textContent = 'Stop Listening';
    icon.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor">
      <rect x="6" y="6" width="12" height="12" rx="2"/>
    </svg>`;
  } else {
    btn.classList.remove('listening');
    label.textContent = 'Start Listening';
    icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
      <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
      <line x1="12" y1="19" x2="12" y2="23"/>
      <line x1="8" y1="23" x2="16" y2="23"/>
    </svg>`;
  }
}

// ── Init ────────────────────────────────────────────────────

document.getElementById('listen-btn').addEventListener('click', () => {
  if (isListening) {
    stopListening();
    // Reset display
    document.getElementById('camelot-badge').classList.remove('active');
    document.getElementById('camelot-number').textContent = '–';
    document.getElementById('camelot-letter').textContent = '';
    document.getElementById('key-name').textContent = 'Stopped';
    document.getElementById('key-type').textContent = '';
    document.getElementById('center-position').textContent = '?';
    document.getElementById('center-position').style.color = '';
    document.getElementById('confidence-fill').style.width = '0%';
    document.getElementById('conf-value').textContent = '—';
    document.getElementById('compat-grid').innerHTML =
      '<div class="compat-empty">Start listening to see compatible keys</div>';
    highlightWheelSegment(null);
  } else {
    startListening();
  }
});

// Build wheel on load
buildWheel();
setStatus('Ready', 'idle');

// Handle page visibility (stop on hide to save resources)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && isListening) {
    stopListening();
  }
});
