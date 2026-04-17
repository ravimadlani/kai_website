/* Kai's Arsenal Penalty Shootout
 * All drawing is procedural on <canvas>. No external sprites.
 * Coordinate system in world units: 960 x 600 (16:10).
 */
(function () {
  'use strict';

  // -------- World / screen layout --------
  const W = 960;
  const H = 600;
  const GOAL = {
    leftPost: 260,
    rightPost: 700,
    crossbar: 170,   // y at top of goal
    line: 312,       // ground line at goal
    planeY: 300,     // y used for save check at arrival
  };
  const PENALTY_SPOT = { x: 480, y: 430 }; // where ball starts (world coords)
  const KICKER_HOME = { x: 440, y: 560 };  // kicker offset from ball (lower + slightly left)

  // -------- State --------
  const state = {
    screen: 'intro',
    round: 1,
    maxRounds: 5,
    goals: 0,
    saves: 0,
    // Trivia round
    questions: [],
    qIdx: 0,
    correct: 0,
    answered: false,
    // Shot
    power: 0,
    shotPhase: 'aiming', // aiming | flying | resolved
    ball: null,
    keeper: null,
    kicker: null,
    result: null, // 'goal' | 'save'
    // Animation
    rafId: 0,
    lastT: 0,
    t: 0,
    sceneStart: 0,
    crowdSeed: Math.random() * 1000,
  };

  // -------- Utility --------
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = t => 1 - Math.pow(1 - t, 2);
  const easeIn = t => t * t;

  function shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  // -------- DOM helpers --------
  const $ = id => document.getElementById(id);
  const screens = {
    intro: $('intro'),
    trivia: $('trivia'),
    shot: $('shot'),
    final: $('final'),
  };

  function showScreen(name) {
    state.screen = name;
    Object.entries(screens).forEach(([k, el]) => {
      el.classList.toggle('screen--active', k === name);
    });
    // Always scroll to top on screen change
    window.scrollTo({ top: 0 });
  }

  function updateScoreChrome() {
    const g = String(state.goals);
    const s = String(state.saves);
    const r = `${Math.min(state.round, state.maxRounds)} / ${state.maxRounds}`;
    ['scoreGoals', 'scoreGoals2'].forEach(id => { if ($(id)) $(id).textContent = g; });
    ['scoreSaves', 'scoreSaves2'].forEach(id => { if ($(id)) $(id).textContent = s; });
    ['roundIndicator', 'roundIndicator2'].forEach(id => { if ($(id)) $(id).textContent = r; });
  }

  // ======================================================
  // TRIVIA FLOW
  // ======================================================
  function startRound() {
    state.qIdx = 0;
    state.correct = 0;
    state.answered = false;
    state.power = 0;
    // Pick 3 questions not used recently (simple random 3)
    state.questions = shuffle(window.ARSENAL_TRIVIA).slice(0, 3);
    updateScoreChrome();
    renderQuestion();
    showScreen('trivia');
    resetDots();
  }

  function resetDots() {
    document.querySelectorAll('.dot').forEach(d => d.removeAttribute('data-state'));
  }

  function renderQuestion() {
    const q = state.questions[state.qIdx];
    $('qNumber').textContent = String(state.qIdx + 1);
    $('questionText').textContent = q.q;
    $('triviaFeedback').textContent = '';
    const wrap = $('answers');
    wrap.innerHTML = '';
    state.answered = false;
    // Shuffle option order but remember correct
    const order = shuffle(q.options.map((text, i) => ({ text, correct: i === q.a })));
    order.forEach(({ text, correct }) => {
      const b = document.createElement('button');
      b.className = 'answer';
      b.type = 'button';
      b.textContent = text;
      b.addEventListener('click', () => handleAnswer(b, correct));
      wrap.appendChild(b);
    });
  }

  function handleAnswer(btn, correct) {
    if (state.answered) return;
    state.answered = true;
    const all = [...document.querySelectorAll('.answer')];
    all.forEach(b => b.setAttribute('disabled', 'true'));
    btn.setAttribute('data-state', correct ? 'correct' : 'wrong');
    if (!correct) {
      // Reveal the correct one
      all.forEach(b => {
        const q = state.questions[state.qIdx];
        if (b.textContent === q.options[q.a]) b.setAttribute('data-state', 'correct');
      });
    }
    // Update dot
    const dot = document.querySelector(`.dot[data-q="${state.qIdx + 1}"]`);
    if (dot) dot.setAttribute('data-state', correct ? 'correct' : 'wrong');
    if (correct) state.correct++;
    $('triviaFeedback').textContent = correct
      ? ['Clinical.', 'Lovely stuff.', 'Cool, calm, composed.', 'That\'s a Gunner!'][Math.floor(Math.random() * 4)]
      : 'Not this time — up the Arsenal!';

    setTimeout(() => {
      state.qIdx++;
      if (state.qIdx < 3) {
        renderQuestion();
      } else {
        finishTrivia();
      }
    }, 1100);
  }

  function finishTrivia() {
    // Power: 3 right = 100%, 2 right = 70%, 1 right = 45%, 0 right = 25%
    const table = [0.25, 0.45, 0.70, 1.0];
    state.power = table[state.correct] ?? 0.5;
    // Show screen FIRST so canvas has layout dimensions, then prepare
    showScreen('shot');
    requestAnimationFrame(() => {
      prepareShot();
    });
  }

  // ======================================================
  // SHOT PHASE — CANVAS GAME
  // ======================================================
  let canvas, ctx, scale = 1;

  function sizeCanvas() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width || W;
    const cssH = rect.height || H;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    scale = canvas.width / W;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }

  function prepareShot() {
    canvas = $('pitch');
    ctx = canvas.getContext('2d');
    sizeCanvas();

    // Power bar UI
    const pct = Math.round(state.power * 100);
    $('powerFill').style.width = pct + '%';
    $('powerValue').textContent = pct + '%';

    const hintText = state.correct >= 3
      ? 'Maximum power — aim for the corners!'
      : state.correct === 0
        ? 'Low power — the keeper will be ready. Aim smart.'
        : 'Tap or click where you want to shoot.';
    $('aimHint').textContent = hintText;

    // Ball
    state.ball = {
      x: PENALTY_SPOT.x, y: PENALTY_SPOT.y, z: 0,
      vx: 0, vy: 0,
      targetX: 0, targetY: 0,
      startT: 0, flightT: 0,
      arc: 0,
      spin: 0,
    };

    // Keeper
    state.keeper = {
      x: 480, y: GOAL.line, homeX: 480,
      shuffleDir: Math.random() < 0.5 ? -1 : 1,
      shufflePhase: Math.random() * Math.PI * 2,
      shuffleSpeed: 1.1 + Math.random() * 0.4,
      shuffleRange: 110,
      jumpT: 0,          // ms remaining in an idle jump
      nextJumpAt: performance.now() + rand(1200, 2800),
      diveDir: 0,        // -1 left, 0 stay, 1 right
      diveT: 0,          // 0..1 progress of dive
      diveStart: 0,
      diveDuration: 700,
      diveCommitted: false,
      finalX: 480,
      armsRaise: 0,
    };

    // Kicker positioned behind-and-left of the ball
    state.kicker = {
      x: KICKER_HOME.x, y: KICKER_HOME.y,
      phase: 'approach', // approach | plant | strike | follow
      approachT: 0,
      strikeT: 0,
    };

    state.shotPhase = 'aiming';
    state.result = null;
    state.sceneStart = performance.now();
    state.lastT = performance.now();

    // Listeners — bind once
    if (!canvas.__bound) {
      canvas.__bound = true;
      canvas.addEventListener('click', onAim);
      canvas.addEventListener('touchstart', onTouchAim, { passive: false });
      window.addEventListener('resize', sizeCanvas);
    }

    // Start loop
    cancelAnimationFrame(state.rafId);
    state.rafId = requestAnimationFrame(tick);
    // Hide any result banner
    const banner = $('resultBanner');
    banner.classList.remove('show', 'save');
    banner.innerHTML = '';
  }

  function worldFromPointer(e) {
    const rect = canvas.getBoundingClientRect();
    const clientX = (e.touches && e.touches[0]?.clientX) ?? e.clientX;
    const clientY = (e.touches && e.touches[0]?.clientY) ?? e.clientY;
    const x = ((clientX - rect.left) / rect.width) * W;
    const y = ((clientY - rect.top) / rect.height) * H;
    return { x, y };
  }

  function onTouchAim(e) {
    e.preventDefault();
    const p = worldFromPointer(e);
    takeShot(p);
  }

  function onAim(e) {
    const p = worldFromPointer(e);
    takeShot(p);
  }

  function takeShot(p) {
    if (state.shotPhase !== 'aiming') return;
    // Clamp inside goal area (a bit generous so we don't punish near-miss clicks)
    const tx = clamp(p.x, GOAL.leftPost - 30, GOAL.rightPost + 30);
    const ty = clamp(p.y, GOAL.crossbar - 20, GOAL.line + 10);

    // With low power, shot has more wobble/inaccuracy.
    const jitter = (1 - state.power) * 40;
    const ax = tx + rand(-jitter, jitter);
    const ay = ty + rand(-jitter * 0.4, jitter * 0.4);

    state.ball.targetX = clamp(ax, GOAL.leftPost - 60, GOAL.rightPost + 60);
    state.ball.targetY = clamp(ay, GOAL.crossbar - 40, GOAL.line + 30);

    // Flight duration scales with power. Max power = 520ms, low = 980ms.
    state.ball.flightT = lerp(980, 520, state.power);
    state.ball.arc = lerp(50, 30, state.power); // arc height

    // Keeper commits dive direction. Higher power => more chance of wrong read.
    const shotDir = Math.sign(tx - 480);
    const correctReadProb = lerp(0.88, 0.36, state.power);
    const goesCorrect = Math.random() < correctReadProb;
    let dive = goesCorrect ? shotDir : -shotDir;
    if (Math.abs(tx - 480) < 40 && Math.random() < 0.5) dive = 0;
    state.keeper.diveDir = dive || 0;
    state.keeper.diveDuration = lerp(700, 520, state.power);

    // Kicker plants then strikes
    state.kicker.phase = 'plant';
    state.kicker.strikeT = 0;
    state.shotPhase = 'winding';
  }

  // -------- Main loop --------
  function tick(now) {
    const dt = Math.min(48, now - state.lastT) / 1000;
    state.lastT = now;
    state.t = now;
    // Keep canvas sized to its CSS box
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const wantW = Math.round(rect.width * dpr);
    if (wantW && wantW !== canvas.width) sizeCanvas();
    update(dt, now);
    draw(now);
    state.rafId = requestAnimationFrame(tick);
  }

  function update(dt, now) {
    // Keeper idle behaviour while aiming
    const k = state.keeper;
    if (state.shotPhase === 'aiming') {
      k.shufflePhase += dt * k.shuffleSpeed;
      k.x = k.homeX + Math.sin(k.shufflePhase) * (k.shuffleRange / 2);
      // Random jump
      if (now > k.nextJumpAt && k.jumpT <= 0) {
        k.jumpT = 420;
        k.nextJumpAt = now + rand(1400, 3200);
      }
      if (k.jumpT > 0) k.jumpT = Math.max(0, k.jumpT - dt * 1000);
      k.armsRaise = 0.25 + 0.15 * Math.sin(k.shufflePhase * 2);
    }

    // Kicker approach — constant small walk animation
    if (state.kicker.phase === 'approach') state.kicker.approachT += dt;

    // Wind up / strike
    if (state.shotPhase === 'winding') {
      state.kicker.strikeT += dt * 1000;
      if (state.kicker.strikeT > 260) {
        // Strike — release ball
        state.shotPhase = 'flying';
        state.ball.startT = now;
        state.keeper.diveStart = now;
        state.keeper.diveCommitted = true;
        state.kicker.phase = 'follow';
      }
    }

    // Flying ball
    if (state.shotPhase === 'flying') {
      const b = state.ball;
      const t = clamp((now - b.startT) / b.flightT, 0, 1);
      // Ball z 0..1 (0 penalty spot, 1 at goal plane)
      b.z = t;
      b.x = lerp(PENALTY_SPOT.x, b.targetX, t);
      const baseY = lerp(PENALTY_SPOT.y, b.targetY, t);
      // Parabolic arc
      b.y = baseY - Math.sin(Math.PI * t) * b.arc;
      b.spin += dt * 18;
      if (t >= 1) {
        resolveShot();
      }
    }

    // Keeper dive animation
    if (state.keeper.diveCommitted) {
      const dvT = clamp((now - state.keeper.diveStart) / state.keeper.diveDuration, 0, 1);
      state.keeper.diveT = dvT;
    }
  }

  function keeperReachAt(t) {
    // Keeper hitbox (world coords) at dive progress t (0..1)
    const k = state.keeper;
    const maxReach = 180; // horizontal extension from start x
    const x0 = k.homeX + Math.sin(k.shufflePhase) * (k.shuffleRange / 2);
    const offset = k.diveDir * maxReach * easeOut(t);
    const cx = x0 + offset;
    const cy = GOAL.line - 20 - (k.diveDir !== 0 ? 30 : 0) + Math.abs(offset) * -0.05; // keeper flies slightly up
    // Hitbox radius grows into the dive
    const rx = 80;
    const ry = 48;
    return { cx, cy, rx, ry };
  }

  function resolveShot() {
    // Post check — if outside goal, no save (miss = goal? here miss = wide/over = save for keeper-ish)
    const b = state.ball;
    const inside = b.targetX > GOAL.leftPost && b.targetX < GOAL.rightPost
      && b.targetY > GOAL.crossbar && b.targetY < GOAL.line + 5;

    // Keeper reach at arrival
    const reach = keeperReachAt(state.keeper.diveT);
    const dx = (b.x - reach.cx) / reach.rx;
    const dy = (b.y - reach.cy) / reach.ry;
    const saved = (dx * dx + dy * dy) <= 1;

    const missedBadly = !inside;
    let result;
    if (missedBadly) {
      // A wayward shot — counts as save for the keeper (post or wide)
      result = 'save';
    } else if (saved) {
      result = 'save';
    } else {
      result = 'goal';
    }
    state.result = result;
    if (result === 'goal') state.goals++; else state.saves++;
    updateScoreChrome();
    state.shotPhase = 'resolved';

    // Banner
    const banner = $('resultBanner');
    banner.innerHTML = `<span>${result === 'goal' ? 'GOOOAL!' : 'SAVED!'}</span>`;
    banner.classList.toggle('save', result === 'save');
    banner.classList.add('show');

    setTimeout(() => {
      banner.classList.remove('show');
      state.round++;
      if (state.round > state.maxRounds) {
        endGame();
      } else {
        startRound();
      }
    }, 1900);
  }

  function endGame() {
    $('finalGoals').textContent = state.goals;
    $('finalSaves').textContent = state.saves;
    const g = state.goals, s = state.saves;
    let title, copy;
    if (g >= 4) { title = 'Wright Wright Wright!'; copy = 'Clinical finishing worthy of Highbury. You’re a Gunner through and through.'; }
    else if (g === 3) { title = 'Match winner'; copy = 'Solid showing. The Emirates is on its feet.'; }
    else if (g === 2) { title = 'Good effort'; copy = 'A brace from the spot. Keep your nerve — there’s more in the locker.'; }
    else if (g === 1) { title = 'One to build on'; copy = 'The keeper had your number — go again.'; }
    else { title = 'Nightmare from twelve yards'; copy = 'Back to the training ground. The Gunners need you sharper.'; }
    $('finalTitle').textContent = title;
    $('finalCopy').textContent = copy;
    showScreen('final');
  }

  // ======================================================
  // DRAWING
  // ======================================================
  function draw(now) {
    // Background gradient sky
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0a1125');
    g.addColorStop(0.45, '#1a2a4a');
    g.addColorStop(0.6, '#27406b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    drawStadium();
    drawPitch();
    drawGoal();
    drawCrowd(now);
    drawKeeper(now);
    drawKicker(now);
    drawBall();
    drawShadow();

    if (state.shotPhase === 'aiming') drawAimOverlay(now);
  }

  function drawStadium() {
    // Far stands (behind goal)
    // Upper tier
    ctx.fillStyle = '#1d1f2b';
    ctx.fillRect(0, 60, W, 110);
    // Middle tier (Arsenal red accents)
    const grd = ctx.createLinearGradient(0, 80, 0, 160);
    grd.addColorStop(0, '#2a0407');
    grd.addColorStop(1, '#100308');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 80, W, 85);

    // Roof lip with floodlight effect
    ctx.fillStyle = '#0e101a';
    ctx.fillRect(0, 50, W, 18);

    // Floodlight glow
    const lights = [170, W - 170];
    lights.forEach(x => {
      const grd2 = ctx.createRadialGradient(x, 52, 4, x, 52, 180);
      grd2.addColorStop(0, 'rgba(255,245,200,0.55)');
      grd2.addColorStop(0.3, 'rgba(255,245,200,0.15)');
      grd2.addColorStop(1, 'rgba(255,245,200,0)');
      ctx.fillStyle = grd2;
      ctx.fillRect(x - 200, 20, 400, 260);
    });

    // Hoarding / ad board behind goal
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 165, W, 16);
    ctx.fillStyle = 'rgba(239,1,7,1)';
    ctx.fillRect(0, 165, W, 3);
    ctx.fillStyle = 'rgba(11,16,32,0.9)';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    for (let i = 60; i < W; i += 180) {
      ctx.fillText('KAI · ARSENAL · COYG', i, 177);
    }
  }

  function drawCrowd(now) {
    // Simple pseudo-crowd: a textured band of reds/whites above the ad board.
    const seed = state.crowdSeed;
    // Use a cached offscreen if needed — but simple noise each frame is fine for small area
    const bandTop = 90;
    const bandH = 72;
    ctx.save();
    ctx.globalAlpha = 0.9;
    // Animated wave of heads (subtle sway)
    const sway = Math.sin(now * 0.003) * 0.4;
    for (let y = bandTop; y < bandTop + bandH; y += 3) {
      for (let x = 0; x < W; x += 4) {
        // Deterministic per-pixel based on seed
        const r = Math.abs(Math.sin((x * 12.9898 + y * 78.233 + seed) ) * 43758.5453);
        const f = r - Math.floor(r);
        const hueChoice = f;
        if (hueChoice < 0.55) ctx.fillStyle = '#b50208';
        else if (hueChoice < 0.78) ctx.fillStyle = '#ededed';
        else if (hueChoice < 0.9) ctx.fillStyle = '#1a1a20';
        else ctx.fillStyle = '#e3b32a';
        const ox = Math.sin((y + x) * 0.1) * sway;
        ctx.fillRect(x + ox, y, 3, 3);
      }
    }
    ctx.restore();

    // Subtle dark veil
    const veil = ctx.createLinearGradient(0, 90, 0, 162);
    veil.addColorStop(0, 'rgba(0,0,0,0.15)');
    veil.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 90, W, 72);
  }

  function drawPitch() {
    // Grass base with perspective stripes
    const top = 165;
    const bottom = H;
    // Base gradient
    const grass = ctx.createLinearGradient(0, top, 0, bottom);
    grass.addColorStop(0, '#2f7a34');
    grass.addColorStop(0.5, '#3ea045');
    grass.addColorStop(1, '#56c25a');
    ctx.fillStyle = grass;
    ctx.fillRect(0, top, W, bottom - top);

    // Stripes using trapezoids (perspective)
    ctx.save();
    for (let i = 0; i < 9; i++) {
      if (i % 2 === 0) continue;
      const t0 = i / 9, t1 = (i + 1) / 9;
      const y0 = lerp(top, bottom, t0);
      const y1 = lerp(top, bottom, t1);
      const spread0 = lerp(100, 900, t0);
      const spread1 = lerp(100, 900, t1);
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      ctx.beginPath();
      ctx.moveTo(W/2 - spread0/2, y0);
      ctx.lineTo(W/2 + spread0/2, y0);
      ctx.lineTo(W/2 + spread1/2, y1);
      ctx.lineTo(W/2 - spread1/2, y1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 6-yard box (perspective trapezoid)
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(330, GOAL.line + 5);
    ctx.lineTo(630, GOAL.line + 5);
    ctx.lineTo(660, GOAL.line + 60);
    ctx.lineTo(300, GOAL.line + 60);
    ctx.closePath();
    ctx.stroke();

    // Penalty area
    ctx.beginPath();
    ctx.moveTo(220, GOAL.line + 60);
    ctx.lineTo(740, GOAL.line + 60);
    ctx.lineTo(820, GOAL.line + 210);
    ctx.lineTo(140, GOAL.line + 210);
    ctx.closePath();
    ctx.stroke();

    // Penalty spot
    ctx.fillStyle = 'white';
    ctx.beginPath();
    ctx.arc(PENALTY_SPOT.x, PENALTY_SPOT.y, 4, 0, Math.PI * 2);
    ctx.fill();

    // D arc (small portion at top of penalty area, we approximate)
    ctx.beginPath();
    ctx.ellipse(PENALTY_SPOT.x, GOAL.line + 120, 90, 28, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
  }

  function drawGoal() {
    const { leftPost, rightPost, crossbar, line } = GOAL;
    // Net background — dark to show through
    const netX = leftPost + 6;
    const netY = crossbar + 4;
    const netW = rightPost - leftPost - 12;
    const netH = line - crossbar - 6;

    // Net backdrop
    ctx.fillStyle = 'rgba(12,16,26,0.55)';
    ctx.fillRect(netX, netY, netW, netH);

    // Net mesh — diagonal lines
    ctx.save();
    ctx.strokeStyle = 'rgba(235,240,255,0.35)';
    ctx.lineWidth = 1;
    const step = 10;
    ctx.beginPath();
    for (let x = netX - netH; x < netX + netW; x += step) {
      ctx.moveTo(x, netY);
      ctx.lineTo(x + netH, netY + netH);
    }
    for (let x = netX; x < netX + netW + netH; x += step) {
      ctx.moveTo(x, netY);
      ctx.lineTo(x - netH, netY + netH);
    }
    ctx.stroke();
    ctx.restore();

    // Posts + crossbar with slight 3D
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1;
    // Left post
    ctx.fillRect(leftPost - 6, crossbar - 4, 8, line - crossbar + 8);
    ctx.strokeRect(leftPost - 6, crossbar - 4, 8, line - crossbar + 8);
    // Right post
    ctx.fillRect(rightPost - 2, crossbar - 4, 8, line - crossbar + 8);
    ctx.strokeRect(rightPost - 2, crossbar - 4, 8, line - crossbar + 8);
    // Crossbar
    ctx.fillRect(leftPost - 6, crossbar - 6, (rightPost - leftPost) + 12, 8);
    ctx.strokeRect(leftPost - 6, crossbar - 6, (rightPost - leftPost) + 12, 8);
    ctx.restore();

    // Goal line on grass
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(leftPost - 40, line + 2);
    ctx.lineTo(rightPost + 40, line + 2);
    ctx.stroke();
  }

  // ---------- Keeper ----------
  function drawKeeper(now) {
    const k = state.keeper;
    const onGroundY = GOAL.line - 6;

    // Compute pose
    let bodyX, bodyY, rotation = 0, stretch = 0, diving = false;
    if (state.keeper.diveCommitted && state.shotPhase !== 'aiming') {
      const t = k.diveT;
      const reach = keeperReachAt(t);
      bodyX = reach.cx;
      bodyY = reach.cy + 10;
      rotation = k.diveDir * (Math.PI / 2) * easeOut(t);
      stretch = easeOut(t);
      diving = k.diveDir !== 0;
    } else {
      // Idle shuffle + small jump
      bodyX = k.homeX + Math.sin(k.shufflePhase) * (k.shuffleRange / 2);
      const jumpProgress = k.jumpT > 0 ? (420 - k.jumpT) / 420 : 0;
      const jumpY = jumpProgress > 0 ? -Math.sin(jumpProgress * Math.PI) * 26 : 0;
      bodyY = onGroundY + jumpY;
    }

    // Shadow
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    const shadowW = diving ? 82 : 40;
    ctx.ellipse(bodyX, onGroundY + 12, shadowW, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Draw keeper
    ctx.save();
    ctx.translate(bodyX, bodyY);
    ctx.rotate(rotation);
    // Body proportions (approx pixel units)
    const scaleBody = 1;
    drawGoalkeeperSprite(ctx, scaleBody, stretch, now);
    ctx.restore();
  }

  function drawGoalkeeperSprite(c, s, stretch, now) {
    // Kit colors (Arsenal GK green / yellow) — we go green for the classic Seaman look
    const kitPrimary = '#F6D800';   // bright yellow
    const kitShade   = '#BE9800';
    const kitTrim    = '#0A3B8E';
    const skin       = '#D3A373';
    const skinShade  = '#9A7246';
    const gloveMain  = '#ffffff';
    const glovePalm  = '#d3231d';
    const shortCol   = '#10294f';
    const sockCol    = '#F6D800';

    // Legs
    c.save();
    const legStance = Math.sin(now * 0.012) * 0.25; // slight idle
    // Back leg
    c.fillStyle = shortCol;
    c.beginPath();
    c.ellipse(-10, 18, 10, 22, legStance * 0.1, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = sockCol;
    c.fillRect(-18, 38, 16, 14);
    c.fillStyle = '#1c1c1c';
    c.fillRect(-20, 50, 22, 6);

    // Front leg
    c.fillStyle = shortCol;
    c.beginPath();
    c.ellipse(10, 18, 10, 22, -legStance * 0.1, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = sockCol;
    c.fillRect(2, 38, 16, 14);
    c.fillStyle = '#1c1c1c';
    c.fillRect(0, 50, 22, 6);

    // Torso (yellow jersey)
    const torsoGrd = c.createLinearGradient(-28, -20, 28, 20);
    torsoGrd.addColorStop(0, kitPrimary);
    torsoGrd.addColorStop(1, kitShade);
    c.fillStyle = torsoGrd;
    c.beginPath();
    c.moveTo(-30, -10);
    c.quadraticCurveTo(-32, 10, -22, 20);
    c.lineTo(22, 20);
    c.quadraticCurveTo(32, 10, 30, -10);
    c.lineTo(20, -22);
    c.lineTo(-20, -22);
    c.closePath();
    c.fill();

    // Chevron / trim (Arsenal-ish zig-zag)
    c.strokeStyle = kitTrim;
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(-20, -10);
    c.lineTo(-6, -2);
    c.lineTo(6, -10);
    c.lineTo(20, -2);
    c.stroke();
    c.fillStyle = '#ffffff';
    c.fillRect(-4, 5, 8, 6); // badge rectangle placeholder
    c.fillStyle = '#EF0107';
    c.fillRect(-3, 6, 6, 4);

    // Neck
    c.fillStyle = skinShade;
    c.fillRect(-5, -24, 10, 6);

    // Arms — outstretched when diving (stretch ~ 1 in full dive)
    const armExt = 14 + stretch * 26;
    // Back arm
    c.save();
    c.translate(-20, -8);
    c.rotate(-0.6 - stretch * 0.8);
    c.fillStyle = kitShade;
    c.fillRect(-armExt, -5, armExt, 10);
    c.fillStyle = skin;
    c.beginPath();
    c.arc(-armExt, 0, 7, 0, Math.PI * 2);
    c.fill();
    // Glove
    drawGlove(c, -armExt - 4, 0, gloveMain, glovePalm);
    c.restore();
    // Front arm
    c.save();
    c.translate(20, -8);
    c.rotate(0.6 + stretch * 0.8);
    c.fillStyle = kitPrimary;
    c.fillRect(0, -5, armExt, 10);
    c.fillStyle = skin;
    c.beginPath();
    c.arc(armExt, 0, 7, 0, Math.PI * 2);
    c.fill();
    drawGlove(c, armExt + 4, 0, gloveMain, glovePalm);
    c.restore();

    // Head
    c.fillStyle = skin;
    c.beginPath();
    c.arc(0, -32, 12, 0, Math.PI * 2);
    c.fill();
    // Hair
    c.fillStyle = '#2a1a10';
    c.beginPath();
    c.arc(0, -36, 12, Math.PI, 0);
    c.closePath();
    c.fill();
    // Ears
    c.fillStyle = skinShade;
    c.beginPath();
    c.arc(-12, -32, 3, 0, Math.PI * 2);
    c.arc(12, -32, 3, 0, Math.PI * 2);
    c.fill();
    // Eyes
    c.fillStyle = '#0a0a0a';
    c.beginPath();
    c.arc(-4, -32, 1.4, 0, Math.PI * 2);
    c.arc(4, -32, 1.4, 0, Math.PI * 2);
    c.fill();
    // Focus brow
    c.strokeStyle = '#1a1109';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(-7, -36); c.lineTo(-1, -35);
    c.moveTo(7, -36); c.lineTo(1, -35);
    c.stroke();
    c.restore();
  }

  function drawGlove(c, x, y, base, palm) {
    c.save();
    c.translate(x, y);
    c.fillStyle = base;
    c.beginPath();
    c.ellipse(0, 0, 10, 7, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = palm;
    c.fillRect(-8, -1, 16, 2);
    c.restore();
  }

  // ---------- Kicker (from behind, lower-left of ball) ----------
  function drawKicker(now) {
    const k = state.kicker;
    const bx = k.x;

    // Subtle bobbing while aiming
    const approachBob = Math.sin(now * 0.008) * 1.2;

    let windUp = 0, followThrough = 0;
    if (state.shotPhase === 'winding') windUp = clamp(k.strikeT / 260, 0, 1);
    if (state.shotPhase !== 'aiming' && state.shotPhase !== 'winding') followThrough = 1;

    const ty = k.y + (state.shotPhase === 'aiming' ? approachBob : 0);

    // Ground shadow (elongates slightly on follow-through)
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath();
    ctx.ellipse(bx, ty + 62, 34 + followThrough * 6, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(bx, ty);

    // ---- Planted left leg ----
    ctx.fillStyle = '#e9e9ea';
    roundedRect(ctx, -20, 4, 14, 22, 4); // white shorts
    // Thigh shading
    ctx.fillStyle = '#c8c8cb';
    ctx.fillRect(-20, 16, 14, 4);
    // Red sock
    const sockGrad = ctx.createLinearGradient(-20, 26, -20, 52);
    sockGrad.addColorStop(0, '#EF0107');
    sockGrad.addColorStop(1, '#B8050B');
    ctx.fillStyle = sockGrad;
    roundedRect(ctx, -19, 26, 12, 26, 3);
    // White sock-top
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-19, 26, 12, 3);
    // Boot
    ctx.fillStyle = '#0d0d10';
    roundedRect(ctx, -22, 50, 18, 8, 3);
    ctx.fillStyle = '#2a2a2e';
    ctx.fillRect(-22, 54, 18, 2);

    // ---- Kicking right leg (swings through) ----
    ctx.save();
    ctx.translate(6, 6);
    const swing = -windUp * 0.55 + followThrough * 0.95;
    ctx.rotate(swing);
    // Thigh
    ctx.fillStyle = '#e9e9ea';
    roundedRect(ctx, -6, 0, 14, 20, 4);
    // Shin
    ctx.fillStyle = '#EF0107';
    roundedRect(ctx, -5, 18, 12, 22, 3);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-5, 18, 12, 3);
    // Boot
    ctx.fillStyle = '#0d0d10';
    roundedRect(ctx, -8, 38, 18, 8, 3);
    // Boot stripes (Arsenal gold)
    ctx.fillStyle = '#DBA111';
    ctx.fillRect(-6, 40, 14, 1);
    ctx.restore();

    // ---- Torso (Arsenal red with white sleeves) ----
    ctx.save();
    const leanY = -windUp * 2 + followThrough * 1;
    ctx.translate(0, leanY);
    const jerseyGrd = ctx.createLinearGradient(-30, -22, 30, 14);
    jerseyGrd.addColorStop(0, '#FF2733');
    jerseyGrd.addColorStop(0.5, '#EF0107');
    jerseyGrd.addColorStop(1, '#B8050B');
    ctx.fillStyle = jerseyGrd;
    ctx.beginPath();
    ctx.moveTo(-22, -20);
    ctx.quadraticCurveTo(-26, -8, -28, 8);
    ctx.lineTo(28, 8);
    ctx.quadraticCurveTo(26, -8, 22, -20);
    ctx.closePath();
    ctx.fill();
    // Collar
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(-8, -20);
    ctx.lineTo(8, -20);
    ctx.lineTo(6, -15);
    ctx.lineTo(-6, -15);
    ctx.closePath();
    ctx.fill();
    // White sleeves (Arsenal)
    ctx.fillStyle = '#f5f5f7';
    roundedRect(ctx, -34, -14, 12, 18, 5);
    roundedRect(ctx, 22, -14, 12, 18, 5);
    // Sleeve cuff (red)
    ctx.fillStyle = '#EF0107';
    ctx.fillRect(-34, 0, 12, 4);
    ctx.fillRect(22, 0, 12, 4);
    // Number 7 on back
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 16px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('7', 0, -2);
    ctx.font = '600 6px Inter, sans-serif';
    ctx.fillText('SAKA', 0, 7);
    ctx.restore();

    // ---- Arms ----
    ctx.save();
    const armSwing = windUp * 0.7 - followThrough * 0.5;
    // Left arm (balance arm)
    ctx.save();
    ctx.translate(-30, -8);
    ctx.rotate(-0.25 - armSwing);
    ctx.fillStyle = '#f5f5f7';
    roundedRect(ctx, -6, 0, 12, 18, 5);
    // Forearm (skin)
    ctx.fillStyle = '#c49368';
    roundedRect(ctx, -5, 16, 10, 14, 4);
    // Hand
    ctx.fillStyle = '#b07d51';
    ctx.beginPath();
    ctx.arc(0, 32, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Right arm (swings opposite)
    ctx.save();
    ctx.translate(30, -8);
    ctx.rotate(0.25 + armSwing * 0.4);
    ctx.fillStyle = '#f5f5f7';
    roundedRect(ctx, -6, 0, 12, 18, 5);
    ctx.fillStyle = '#c49368';
    roundedRect(ctx, -5, 16, 10, 14, 4);
    ctx.fillStyle = '#b07d51';
    ctx.beginPath();
    ctx.arc(0, 32, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // ---- Neck + head (back) ----
    // Neck
    ctx.fillStyle = '#9f7147';
    roundedRect(ctx, -5, -24, 10, 7, 2);
    // Head — back of a dark-haired head
    const headGrd = ctx.createRadialGradient(-2, -36, 2, 0, -34, 15);
    headGrd.addColorStop(0, '#3a2616');
    headGrd.addColorStop(1, '#1a0f08');
    ctx.fillStyle = headGrd;
    ctx.beginPath();
    ctx.ellipse(0, -34, 12, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    // Fade of hairline
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-10, -26); ctx.quadraticCurveTo(0, -22, 10, -26);
    ctx.stroke();
    // Ears
    ctx.fillStyle = '#9f7147';
    ctx.beginPath();
    ctx.arc(-11, -34, 2.4, 0, Math.PI * 2);
    ctx.arc(11, -34, 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function roundedRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.arcTo(x + w, y, x + w, y + r, r);
    c.lineTo(x + w, y + h - r);
    c.arcTo(x + w, y + h, x + w - r, y + h, r);
    c.lineTo(x + r, y + h);
    c.arcTo(x, y + h, x, y + h - r, r);
    c.lineTo(x, y + r);
    c.arcTo(x, y, x + r, y, r);
    c.closePath();
    c.fill();
  }

  // ---------- Ball ----------
  function drawBall() {
    const b = state.ball;
    if (!b) return;
    const z = b.z || 0;
    const size = lerp(14, 9, z);

    // Shadow drawn separately in drawShadow
    // Ball
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.spin);
    // Base white
    const g = ctx.createRadialGradient(-size*0.3, -size*0.3, size*0.1, 0, 0, size);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.8, '#e8e8e8');
    g.addColorStop(1, '#b5b5b5');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, size, 0, Math.PI * 2);
    ctx.fill();
    // Pentagon pattern (simple)
    ctx.fillStyle = '#0a0a0a';
    for (let i = 0; i < 5; i++) {
      const a = (Math.PI * 2 * i) / 5;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * size * 0.45, Math.sin(a) * size * 0.45, size * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    // Arsenal accent dot
    ctx.fillStyle = '#EF0107';
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawShadow() {
    const b = state.ball;
    if (!b) return;
    const z = b.z || 0;
    const size = lerp(14, 9, z);
    const shadowY = lerp(PENALTY_SPOT.y, GOAL.line + 2, z);
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(b.x, shadowY + 8, size * 1.1, size * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawAimOverlay(now) {
    // Crosshair wandering hint — a pulsing target appears in goal center
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.005);
    ctx.save();
    ctx.globalAlpha = 0.25 + 0.2 * pulse;
    ctx.strokeStyle = '#DBA111';
    ctx.lineWidth = 2;
    const x = 480, y = 240;
    ctx.beginPath();
    ctx.arc(x, y, 14 + pulse * 4, 0, Math.PI * 2);
    ctx.moveTo(x - 22, y); ctx.lineTo(x - 6, y);
    ctx.moveTo(x + 6, y); ctx.lineTo(x + 22, y);
    ctx.moveTo(x, y - 22); ctx.lineTo(x, y - 6);
    ctx.moveTo(x, y + 6); ctx.lineTo(x, y + 22);
    ctx.stroke();
    ctx.restore();
  }

  // ======================================================
  // Kick-off
  // ======================================================
  function resetGame() {
    state.round = 1;
    state.goals = 0;
    state.saves = 0;
    updateScoreChrome();
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('btnStart').addEventListener('click', () => {
      resetGame();
      startRound();
    });
    $('btnReplay').addEventListener('click', () => {
      resetGame();
      startRound();
    });
    // Polyfill roundRect if needed
    if (!CanvasRenderingContext2D.prototype.roundRect) {
      CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
        const radius = typeof r === 'number' ? r : 4;
        this.beginPath();
        this.moveTo(x + radius, y);
        this.arcTo(x + w, y, x + w, y + h, radius);
        this.arcTo(x + w, y + h, x, y + h, radius);
        this.arcTo(x, y + h, x, y, radius);
        this.arcTo(x, y, x + w, y, radius);
        this.closePath();
      };
    }
  });
})();
