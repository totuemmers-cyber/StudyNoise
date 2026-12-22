// Checks for the parts that are easy to break without noticing: the loudness
// calibration, and the service worker. No dependencies; needs Node 20 or later.
//
//   node --test

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

require("../noise-dsp.js");
const { generators, calibrate } = globalThis.StudyNoiseDSP;

const RATE = 44100;
const SECONDS = 8;
const TARGET_DB = -20; // the common A-weighted level

// Where each track should sit relative to that level, in dB. The deep ones run
// out of headroom before they reach it; Speech Masking is louder on purpose.
const OFFSET_DB = { ocean: -4, black: -9.5, rumble: -9, speech: 2 };
const TOLERANCE_DB = 1.5;

// Play a track at full volume. The slow swells and gusts run faster, as they do
// in calibration, so a few seconds show the long-term level.
function render(type, babble) {
  const options = { babble, modSpeed: 128 };
  const { gain } = calibrate(type, RATE, { babble });
  const gen = generators[type](RATE, options);
  for (let i = 0; i < RATE / 4; i++) gen.next(); // let the filters settle
  const left = new Float64Array(RATE * SECONDS);
  const right = new Float64Array(left.length);
  for (let i = 0; i < left.length; i++) {
    left[i] = gen.next() * gain;
    right[i] = gen.right * gain;
  }
  return { left, right };
}

// In-place radix-2 FFT.
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len *= 2) {
    for (let k = 0; k < len / 2; k++) {
      const c = Math.cos((-2 * Math.PI * k) / len);
      const s = Math.sin((-2 * Math.PI * k) / len);
      for (let a = k; a < n; a += len) {
        const b = a + len / 2;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

// Average power spectrum: spectrum[k] belongs to k * RATE / FFT_SIZE Hz.
const FFT_SIZE = 8192;
function spectrumOf(signal) {
  const n = FFT_SIZE;
  const spectrum = new Float64Array(n / 2);
  let blocks = 0;
  for (let start = 0; start + n <= signal.length; start += n, blocks++) {
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
      re[i] = signal[start + i] * hann;
    }
    fft(re, im);
    for (let k = 1; k < n / 2; k++) spectrum[k] += re[k] ** 2 + im[k] ** 2;
  }
  // 2: the mirrored half; 0.375: the Hann window's power
  return spectrum.map((power) => (2 * power) / (blocks * n * n * 0.375));
}

// A-weighted level in dB, from the spectrum and the standard's own formula — a
// different route from the filter in noise-dsp.js, so it checks that one too.
function loudnessDb(signal) {
  let sum = 0;
  spectrumOf(signal).forEach((power, k) => {
    const f2 = ((k * RATE) / FFT_SIZE) ** 2;
    const weight =
      (1.2589 * 12194 ** 2 * f2 * f2) /
      ((f2 + 20.6 ** 2) *
        Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) *
        (f2 + 12194 ** 2));
    sum += power * weight ** 2;
  });
  return 10 * Math.log10(sum);
}

// Level around one frequency (a third of an octave wide) relative to the level
// around 1 kHz, in dB per hertz.
function levelAt(spectrum, hz) {
  const around = (centre) => {
    const from = Math.round((centre * 0.89 * FFT_SIZE) / RATE);
    const to = Math.round((centre * 1.12 * FFT_SIZE) / RATE);
    let sum = 0;
    for (let k = from; k <= to; k++) sum += spectrum[k];
    return sum / (to - from + 1);
  };
  return 10 * Math.log10(around(hz) / around(1000));
}

for (const type of Object.keys(generators)) {
  for (const babble of type === "speech" ? [true, false] : [true]) {
    test(`sound: ${type}${babble ? "" : " (steady)"}`, () => {
      const { left, right } = render(type, babble);

      let over = 0;
      let cross = 0;
      let powerL = 0;
      let powerR = 0;
      for (let i = 0; i < left.length; i++) {
        if (Math.abs(left[i]) > 1) over++;
        cross += left[i] * right[i];
        powerL += left[i] ** 2;
        powerR += right[i] ** 2;
      }
      assert.ok(Number.isFinite(powerL + powerR), "produces numbers");

      const offset = loudnessDb(left) - TARGET_DB;
      const expected = OFFSET_DB[type] || 0;
      assert.ok(
        Math.abs(offset - expected) < TOLERANCE_DB,
        `is ${offset.toFixed(1)} dB from the common level, expected ${expected}`
      );
      assert.ok(over / left.length < 1e-3, `${over} samples beyond full scale`);
      const correlation = cross / Math.sqrt(powerL * powerR);
      assert.ok(Math.abs(correlation) < 0.2, `ears correlate: ${correlation}`);
    });
  }
}

test("sound: grey follows the ear's equal-loudness contour", () => {
  const spectrum = spectrumOf(render("grey").left);
  // ISO 226, halfway between 40 and 60 phon, relative to 1 kHz
  const contour = { 80: 25.3, 125: 18.1, 250: 9, 500: 2.5, 3150: -4, 10000: 13.7 };
  for (const [hz, expected] of Object.entries(contour)) {
    const level = levelAt(spectrum, Number(hz));
    assert.ok(
      Math.abs(level - expected) < 4,
      `${hz} Hz: ${level.toFixed(1)} dB, expected ${expected}`
    );
  }
});

test("sound: rumble masking reaches beyond the bass", () => {
  // Traffic indoors is about 34 dB weaker (per hertz) at 1 kHz than at 100 Hz.
  // A masker that falls off much faster leaves the tyre noise uncovered.
  const bass = levelAt(spectrumOf(render("rumble").left), 100);
  assert.ok(bass > 25 && bass < 38, `bass is ${bass.toFixed(1)} dB up`);
});

test("every card on the page has a generator, and the other way round", () => {
  const cards = [...read("index.html").matchAll(/data-type="(\w+)"/g)];
  assert.deepEqual(
    cards.map((m) => m[1]).sort(),
    Object.keys(generators).sort()
  );
});

// --- Service worker ----------------------------------------------------------

// Run sw.js against stand-ins for the browser's cache storage and network. The
// "network is slow" timeout only fires when `slow` is set, and then at once.
function loadServiceWorker({ cacheNames = [], stored, respond, slow } = {}) {
  const handlers = {};
  const timeouts = [];
  const names = new Set(cacheNames);
  const context = {
    URL,
    setTimeout: (callback) => {
      timeouts.push(callback);
      if (slow) callback();
    },
    fetch: () => respond(),
    caches: {
      keys: async () => [...names],
      delete: async (name) => names.delete(name),
      open: async () => ({ match: async () => stored, put: async () => {} }),
    },
    self: {
      addEventListener: (type, handler) => (handlers[type] = handler),
      clients: { claim: async () => {} },
      location: { origin: "https://example.test" },
    },
  };
  const files = vm.runInNewContext(read("sw.js") + "\n;FILES", context);
  return { handlers, names, timeouts, files: [...files] };
}

function fetchThrough({ handlers }) {
  let answer;
  handlers.fetch({
    request: { method: "GET", url: "https://example.test/" },
    respondWith: (promise) => (answer = promise),
    waitUntil: () => {},
  });
  return answer;
}

test("service worker: only ever deletes its own old caches", async () => {
  const { handlers, names } = loadServiceWorker({
    cacheNames: ["another-app-v3", "studynoise-v0"],
  });
  let done;
  handlers.activate({ waitUntil: (promise) => (done = promise) });
  await done;
  assert.deepEqual([...names], ["another-app-v3"]);
});

test("service worker: keeps every file the app needs offline", () => {
  const { files } = loadServiceWorker();
  for (const file of files) {
    assert.ok(file === "./" || fs.existsSync(path.join(ROOT, file)), file);
  }
  const needed = [
    ...[...read("index.html").matchAll(/(?:src|href)="([^"]+)"/g)],
    ...[...read("manifest.webmanifest").matchAll(/"src": "([^"]+)"/g)],
  ].map((m) => m[1]);
  const worklet = read("noise.js").match(/WORKLET_FILES = (\[[^\]]+\])/);
  needed.push(...JSON.parse(worklet[1]));
  assert.ok(needed.length > 5);
  for (const file of needed) assert.ok(files.includes(file), `${file} missing`);
});

test("service worker: falls back to the stored copy", async () => {
  const stored = { status: 200, ok: true, from: "stored" };
  const reply = (status) => async () => ({
    status,
    ok: status === 200,
    from: "network",
    clone: () => ({}),
  });
  const from = async (options) =>
    (await fetchThrough(loadServiceWorker(options))).from;

  assert.equal(await from({ stored, respond: reply(200) }), "network");
  assert.equal(await from({ stored, respond: reply(503) }), "stored");
  assert.equal(await from({ respond: reply(503) }), "network");
  assert.equal(
    await from({ stored, respond: () => Promise.reject(new Error("offline")) }),
    "stored"
  );
});

test("service worker: waits for a stuck network only once", async () => {
  const stored = { status: 200, ok: true, from: "stored" };
  const never = () => new Promise(() => {});
  const worker = loadServiceWorker({ stored, respond: never, slow: true });

  assert.equal((await fetchThrough(worker)).from, "stored");
  assert.equal(worker.timeouts.length, 1);
  assert.equal((await fetchThrough(worker)).from, "stored");
  assert.equal(worker.timeouts.length, 1, "the second file did not wait");
});
