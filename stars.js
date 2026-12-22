// Ambient background: a sparse twinkling starfield with the occasional
// shooting star drifting from the upper-right toward the lower-left.
//
// Kept deliberately subtle and infrequent so it reads as gentle background
// motion rather than a busy meteor shower. Honours prefers-reduced-motion by
// rendering a single static field with no animation.
//
// The page is typically left open for hours, and ANY running animation makes
// the browser redraw it (blurred card included) on every frame. So once nobody
// has touched the page for a while, all decorative motion comes to rest — the
// stars here, and the CSS animations through the `is-resting` class — and it
// picks up where it left off at the next sign of life.

(function () {
  "use strict";

  const REST_AFTER_MS = 30000; // hold still after this long without any input
  const AREA_PER_STAR = 44000; // CSS px² per star, at a pixel ratio of 1

  const canvas = document.getElementById("stars");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches;

  // All positions and sizes are in CSS pixels; the canvas transform scales them.
  let w = 0;
  let h = 0;
  let dpr = 1;
  let seededW = 0; // the area that has been given its stars so far
  let seededH = 0;
  const twinkles = [];
  const shooting = [];
  let nextSpawn = 1.0; // seconds until the first streak
  let last = 0;
  let clock = 0; // seconds of animation shown; stands still while resting
  let lastActivity = performance.now();
  let resting = false;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Stars that are already there stay put, and only newly uncovered area gets
    // new ones: a phone resizes the page every time its address bar slides in
    // or out, and the whole sky must not jump when it does.
    if (w > seededW) {
      seed(seededW, 0, w - seededW, seededH);
      seededW = w;
    }
    if (h > seededH) {
      seed(0, seededH, seededW, h - seededH);
      seededH = h;
    }
    // Resizing wiped the canvas, and there may be no next frame to redraw it.
    drawField();
  }

  function seed(x, y, width, height) {
    const expected = (width * height * dpr) / AREA_PER_STAR;
    // Round up or down at random, so that thin strips get their fair share.
    const count = Math.floor(expected + Math.random());
    for (let i = 0; i < count; i++) {
      twinkles.push({
        x: x + Math.random() * width,
        y: y + Math.random() * height,
        r: Math.random() * 1.1 + 0.3,
        base: Math.random() * 0.3 + 0.1, // resting brightness
        phase: Math.random() * Math.PI * 2,
        speed: Math.random() * 0.8 + 0.3,
      });
    }
  }

  function spawnShooting() {
    const speed = Math.random() * 120 + 160; // px per second
    const angle = ((Math.random() * 12 + 28) * Math.PI) / 180; // below horizontal
    shooting.push({
      x: (Math.random() * 0.6 + 0.45) * w, // start in the right portion
      y: (Math.random() * 0.35 - 0.1) * h, // start near the top
      vx: -Math.cos(angle) * speed, // travel left...
      vy: Math.sin(angle) * speed, // ...and down
      len: Math.random() * 60 + 60, // tail length
      life: 0,
      ttl: Math.random() * 1.2 + 1.4, // seconds
    });
  }

  function drawField() {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#dfe4ff";
    for (const s of twinkles) {
      const swing = reduceMotion ? 0 : Math.sin(clock * s.speed + s.phase) * 0.6;
      ctx.globalAlpha = s.base * (1 + swing);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function frame(t) {
    const dt = Math.min(Math.max(0, t - last) / 1000, 0.05);
    last = t;
    clock += dt;
    drawField();

    // Time to rest: launch nothing new, let a streak in flight finish, stop.
    const idle = t - lastActivity > REST_AFTER_MS;
    if (idle && !shooting.length) {
      resting = true;
      document.body.classList.add("is-resting");
      return;
    }

    nextSpawn -= dt;
    if (nextSpawn <= 0 && !idle) {
      spawnShooting();
      nextSpawn = Math.random() * 3 + 2.2; // 2.2 - 5.2s between streaks
    }

    for (let i = shooting.length - 1; i >= 0; i--) {
      const m = shooting[i];
      m.life += dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;

      const ratio = m.life / m.ttl;
      if (ratio >= 1 || m.x < -m.len || m.y > h + m.len) {
        shooting.splice(i, 1);
        continue;
      }

      const alpha = Math.sin(ratio * Math.PI) * 0.6; // ease in and out
      const norm = Math.hypot(m.vx, m.vy) || 1;
      const tx = m.x - (m.vx / norm) * m.len;
      const ty = m.y - (m.vy / norm) * m.len;

      const grad = ctx.createLinearGradient(m.x, m.y, tx, ty);
      grad.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
      grad.addColorStop(0.4, `rgba(180, 200, 255, ${alpha * 0.5})`);
      grad.addColorStop(1, "rgba(180, 200, 255, 0)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 1.4, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    requestAnimationFrame(frame);
  }

  function wake() {
    lastActivity = performance.now();
    if (!resting) return;
    resting = false;
    document.body.classList.remove("is-resting");
    requestAnimationFrame(frame);
  }

  resize();
  window.addEventListener("resize", resize);

  if (!reduceMotion) {
    ["pointerdown", "pointermove", "keydown", "scroll"].forEach((type) =>
      window.addEventListener(type, wake, { passive: true, capture: true })
    );
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") wake();
    });
    requestAnimationFrame(frame);
  }
})();
