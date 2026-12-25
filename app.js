// ═══════════════════════════════════════════════════════════════════════
// SPECTRAL DRIFT — Interference Field with Atmospheric Turbulence
//
// Conceptual soul: multiple RF sources emitting coherent wavefronts,
// their superposition made visible. Tropospheric turbulence (Perlin noise)
// distorts the phase of propagating wavefronts — a phenomenon any
// licensed radio operator would recognize as multipath scatter.
// ═══════════════════════════════════════════════════════════════════════

const CANVAS_SIZE = 800;

let params = {
    seed:         12345,
    emitterCount: 5,
    frequency:    0.015,
    speed:        1.0,
    distortion:   1.2,
    noiseScale:   0.003,
    cellSize:     4,
    warmColor:    '#d97757',
    coolColor:    '#6a9bcc',
    bgColor:      '#0d0c0b'
};

const DEFAULT_PARAMS = {...params};

// Parsed RGB triples for blending
let warmRGB = hexToRGB(params.warmColor);
let coolRGB = hexToRGB(params.coolColor);
let bgRGB   = hexToRGB(params.bgColor);

// Runtime state
let emitters   = [];   // [{x, y, phase, detune}]
let distGrid   = null; // Float32Array: precomputed distances
let t          = 0;
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let paused     = lessMotion; // still image first; Resume starts it
let ready      = false; // p5.js is in and setup() ran: before that, controls only store their values
const pauseBtn = document.getElementById('pause-btn');

// ── Helpers ──────────────────────────────────────────────────────────

function hexToRGB(hex) {
    const h = hex.replace('#', '');
    return {
        r: parseInt(h.slice(0,2), 16),
        g: parseInt(h.slice(2,4), 16),
        b: parseInt(h.slice(4,6), 16)
    };
}

function lerpVal(a, b, v) { return a + (b - a) * v; }

// ── p5.js entry points ───────────────────────────────────────────────

function setup() {
    const cnv = createCanvas(CANVAS_SIZE, CANVAS_SIZE);
    cnv.parent('canvas-container');
    pixelDensity(1);
    frameRate(30);
    document.getElementById('loading-msg').style.display = 'none';
    cnv.elt.setAttribute('role', 'img');
    cnv.elt.setAttribute('aria-label', 'Animated wave interference pattern');
    ready = true;
    initializeSystem();
}

function draw() {
    if (paused) return;
    renderField();
    t++;
}

// While paused, a change to a slider, color or seed still has to show.
function redrawIfPaused() { if (ready && paused) renderField(); }

// ── Core algorithm ───────────────────────────────────────────────────

function initializeSystem() {
    if (!ready) return;
    randomSeed(params.seed);
    noiseSeed(params.seed);
    t = 0;
    emitters = [];

    const margin = CANVAS_SIZE * 0.12;
    for (let i = 0; i < params.emitterCount; i++) {
        emitters.push({
            x:      random(margin, CANVAS_SIZE - margin),
            y:      random(margin, CANVAS_SIZE - margin),
            phase:  random(TWO_PI),
            detune: random(-0.04, 0.04)   // slight frequency detuning per source
        });
    }

    precomputeDistances();
    redrawIfPaused();
}

function precomputeDistances() {
    const cell = Math.max(1, params.cellSize);
    const cols = Math.ceil(CANVAS_SIZE / cell);
    const rows = Math.ceil(CANVAS_SIZE / cell);
    const n    = params.emitterCount;

    distGrid = new Float32Array(rows * cols * n);

    for (let row = 0; row < rows; row++) {
        const cy = row * cell + cell * 0.5;
        for (let col = 0; col < cols; col++) {
            const cx  = col * cell + cell * 0.5;
            const base = (row * cols + col) * n;
            for (let e = 0; e < emitters.length; e++) {
                const dx = cx - emitters[e].x;
                const dy = cy - emitters[e].y;
                distGrid[base + e] = Math.sqrt(dx * dx + dy * dy);
            }
        }
    }
}

function renderField() {
    const cell   = Math.max(1, params.cellSize);
    const cols   = Math.ceil(CANVAS_SIZE / cell);
    const rows   = Math.ceil(CANVAS_SIZE / cell);
    const n      = emitters.length;

    const tSpeed = t * params.speed * 0.038;
    const tDrift = t * 0.00022;
    const ns     = params.noiseScale;
    const dist   = params.distortion;
    const freq   = params.frequency;

    loadPixels();

    for (let row = 0; row < rows; row++) {
        const py = row * cell;
        const cy = py + cell * 0.5;

        for (let col = 0; col < cols; col++) {
            const px  = col * cell;
            const cx  = px + cell * 0.5;
            const dBase = (row * cols + col) * n;

            // ── Atmospheric distortion (two offset noise planes) ──
            const nx1 = noise(cx * ns,         cy * ns,         tDrift)       - 0.5;
            const nx2 = noise(cx * ns + 83.7,  cy * ns + 61.2,  tDrift + 0.5) - 0.5;
            const dPhase = (nx1 + nx2) * dist * Math.PI;

            // ── Interference summation ──
            let sum = 0;
            for (let e = 0; e < n; e++) {
                const d   = distGrid[dBase + e];
                const ef  = freq * (1.0 + emitters[e].detune);
                const att = 1.0 / (1.0 + d * 0.0011);
                const wav = Math.sin(d * ef - tSpeed + emitters[e].phase + dPhase);
                sum += wav * att;
            }
            sum /= n;  // ≈ [-1, 1]

            // ── Color mapping: bg → warm (positive) / cool (negative) ──
            let r, g, b;
            if (sum >= 0) {
                const v = Math.pow(Math.min(sum * 1.6, 1.0), 0.72);
                r = Math.round(lerpVal(bgRGB.r, warmRGB.r, v));
                g = Math.round(lerpVal(bgRGB.g, warmRGB.g, v));
                b = Math.round(lerpVal(bgRGB.b, warmRGB.b, v));
            } else {
                const v = Math.pow(Math.min(-sum * 1.6, 1.0), 0.72);
                r = Math.round(lerpVal(bgRGB.r, coolRGB.r, v));
                g = Math.round(lerpVal(bgRGB.g, coolRGB.g, v));
                b = Math.round(lerpVal(bgRGB.b, coolRGB.b, v));
            }

            // ── Write pixels for this cell ──
            const endCol = Math.min(px + cell, CANVAS_SIZE);
            const endRow = Math.min(py + cell, CANVAS_SIZE);
            for (let y = py; y < endRow; y++) {
                let idx = (y * CANVAS_SIZE + px) * 4;
                for (let x = px; x < endCol; x++) {
                    pixels[idx]     = r;
                    pixels[idx + 1] = g;
                    pixels[idx + 2] = b;
                    pixels[idx + 3] = 255;
                    idx += 4;
                }
            }
        }
    }

    updatePixels();
}

// ── Parameter handlers ───────────────────────────────────────────────

function updateParamLive(name, value) {
    params[name] = value;
    document.getElementById(name + '-value').textContent =
        Number.isInteger(value) ? value : value.toFixed(
            name === 'noiseScale' ? 4 : (name === 'frequency' ? 3 : 1)
        );
    redrawIfPaused();
}

function updateParamReinit(name, value) {
    params[name] = value;
    document.getElementById(name + '-value').textContent = value;
    initializeSystem();
}

function updateColor(id, value) {
    params[id] = value;
    document.getElementById(id + '-value').textContent = value;
    if (id === 'warmColor') warmRGB = hexToRGB(value);
    if (id === 'coolColor') coolRGB = hexToRGB(value);
    if (id === 'bgColor')   bgRGB   = hexToRGB(value);
    redrawIfPaused();
}

// ── Seed controls ─────────────────────────────────────────────────────

function updateSeedDisplay() {
    document.getElementById('seed-input').value = params.seed;
}

function updateSeed() {
    const v = parseInt(document.getElementById('seed-input').value);
    if (v && v > 0) { params.seed = v; initializeSystem(); }
    else { updateSeedDisplay(); }
}

function previousSeed() {
    params.seed = Math.max(1, params.seed - 1);
    updateSeedDisplay(); initializeSystem();
}

function nextSeed() {
    params.seed++;
    updateSeedDisplay(); initializeSystem();
}

function randomSeedAndUpdate() {
    params.seed = Math.floor(Math.random() * 999999) + 1;
    updateSeedDisplay(); initializeSystem();
}

// ── Actions ───────────────────────────────────────────────────────────

function togglePause() {
    paused = !paused;
    showPauseState();
}

function showPauseState() {
    pauseBtn.textContent = paused ? '▶ Resume' : '⏸ Pause';
}

function doSaveCanvas() {
    if (ready) saveCanvas('spectral-drift-' + params.seed, 'png');
}

function resetParameters() {
    params = {...DEFAULT_PARAMS};

    warmRGB = hexToRGB(params.warmColor);
    coolRGB = hexToRGB(params.coolColor);
    bgRGB   = hexToRGB(params.bgColor);

    // Restore sliders
    const sliders = ['emitterCount','frequency','speed','distortion','noiseScale','cellSize'];
    sliders.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.value = params[id];
            document.getElementById(id + '-value').textContent = params[id];
        }
    });

    // Restore colors
    ['warmColor','coolColor','bgColor'].forEach(id => {
        document.getElementById(id).value = params[id];
        document.getElementById(id + '-value').textContent = params[id];
    });

    paused = lessMotion;
    showPauseState();

    updateSeedDisplay();
    initializeSystem();
}

// ── Wiring ────────────────────────────────────────────────────────────
// Here and not in the HTML: the CSP (_headers) runs no onclick or oninput.

const ACTIONS = { previousSeed, nextSeed, randomSeedAndUpdate, resetParameters, togglePause, doSaveCanvas };
document.querySelectorAll('[data-action]').forEach(b => b.addEventListener('click', ACTIONS[b.dataset.action]));

const onInput = (ids, fn) => ids.forEach(id => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => fn(id, el.value));
});
onInput(['frequency', 'speed', 'distortion', 'noiseScale'], (id, v) => updateParamLive(id, parseFloat(v)));
onInput(['emitterCount', 'cellSize'], (id, v) => updateParamReinit(id, parseInt(v)));
onInput(['warmColor', 'coolColor', 'bgColor'], updateColor);
document.getElementById('seed-input').addEventListener('change', updateSeed);

updateSeedDisplay();
showPauseState();

window.addEventListener('load', () => {
    if (typeof p5 === 'undefined') {
        document.getElementById('loading-msg').textContent = 'The drawing library did not load. Check your connection and reload the page.';
    }
});

// ── fotos' album notice ───────────────────────────────────────────────
// p5.js starts on the window's `load`, and a <script> in the HTML holds `load` until it answers: with fotos slow, the art
// waited for another site. A preload (in the <head>) holds nothing, so the script only goes in once it has arrived.

const notice = document.querySelector('link[rel="preload"][as="script"]');
const addNotice = () => {
    const s = document.createElement('script');
    s.src = notice.href;
    document.body.append(s);
};
if (performance.getEntriesByName(notice.href).length) addNotice();
else notice.addEventListener('load', addNotice);
