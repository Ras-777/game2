// ===== game.js (исправленный полный) =====

// --- Настройка canvas ---
let canvas = document.getElementById('game');
let ctx = (canvas && canvas.getContext) ? canvas.getContext('2d') : null;
function resize() { if (!canvas) return; canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
window.addEventListener('resize', resize);
if (!canvas || !ctx) {
  // Подождём загрузки DOM и попытаемся инициализировать снова
  window.addEventListener('DOMContentLoaded', () => {
    canvas = document.getElementById('game');
    if (!canvas) { console.error('Canvas element with id="game" not found'); return; }
    ctx = canvas.getContext('2d');
    resize();
    // обновить UI/рендер если нужно
    if (typeof updateUI === 'function') updateUI();
    if (typeof render === 'function') render();
  });
} else {
  resize();
}

// --- Игра: состояние ---
let lastTime = 0;
let accumScore = 0; // аккумулирует дробную часть очков
let score = 0;
let coins = parseInt(localStorage.getItem('coins') || '0');
let gamePaused = true; // true — пока меню открыт или пауза
let gameActive = false; // true после нажатия Start
let frameCount = 0;

// Игрок
const player = {
  x: 120,
  y: canvas.height / 2,
  size: 56,
  dy: 0,
  gravity: 0.6,
  jumpPower: -12,
  skin: 0,
  immortal: false
};

// Массивы объектов
let obstacles = [];
let coinsArray = [];
let particles = [];
let boss = null;
let bossActive = false;
let lastBossScore = 0;
// новые переменные для конфетти
const confettiColors = ['#ff5252','#ffea00','#4caf50','#2196f3','#ff4081','#ff9800'];
let lastConfettiScore = 0;

// новые переменные: звук, комбо (убраны timeScale и slowTimer)
let audioEnabled = true;
let audioCtx = null;
let coinCombo = 0;
let comboTimer = 0;
const comboTimeout = 1.6; // сброс комбо (сек)

// добавлено: контроль дистанции между спавнами препятствий
let lastObstacleX = -9999;
let obstacleSpeed = 6; // <-- глобальная скорость препятствий (меняется из админки)
const minObstacleSpacing = Math.max(220, player.size * 4); // минимальное горизонтальное расстояние между спавнами

// NEW: таймер и ковёрдаун для спавнов (устойчивый механизм)
let spawnTimer = 999;
const spawnCooldown = 0.9; // секунда мин. между попытками спавна (можно уменьшить)

// Коллекции (скины/питомцы)
const skins = Array.from({length:20}, (_,i)=>({id:i, name:`Skin ${i+1}`, owned: i===0}));
const pets = [
  {id:0, name:'Buddy', rarity:'Common', cost:500, owned:false, color:'#ffd54a'},
  {id:1, name:'Blink', rarity:'Rare', cost:1000, owned:false, color:'#4dd0e1'},
  {id:2, name:'Nova', rarity:'Epic', cost:2000, owned:false, color:'#b39ddb'},
  {id:3, name:'Astra', rarity:'Legendary', cost:5000, owned:false, color:'#ffee58'}
];
let activePet = JSON.parse(localStorage.getItem('activePet')||'null');

// Leaderboard & playerName
let leaderboard = JSON.parse(localStorage.getItem('leaderboard') || '[]');
// replace prompt-based init with non-blocking default
let playerName = localStorage.getItem('playerName') || 'Player';
// no immediate setItem here (saved on explicit login)

// Admin combo
const adminCombo = ['KeyA','KeyD','KeyM','KeyI','KeyN'];
let adminInput = [];

// --- Утилиты сохранения/загрузки ---
function saveProgress() {
  localStorage.setItem('coins', String(coins));
  localStorage.setItem('playerSkin', String(player.skin));
  localStorage.setItem('activePet', JSON.stringify(activePet));
  skins.forEach(s => localStorage.setItem('skin_' + s.id, s.owned ? '1' : '0'));
  pets.forEach(p => localStorage.setItem('pet_' + p.id, p.owned ? '1' : '0'));
  localStorage.setItem('leaderboard', JSON.stringify(leaderboard.slice(0, 50)));
}
function loadProgress() {
  coins = parseInt(localStorage.getItem('coins') || '0');
  const ps = localStorage.getItem('playerSkin'); if (ps !== null) player.skin = parseInt(ps);
  const active = localStorage.getItem('activePet'); if (active && active !== 'null') activePet = JSON.parse(active);
  skins.forEach(s => { s.owned = localStorage.getItem('skin_' + s.id) === '1' || s.owned; });
  pets.forEach(p => { p.owned = localStorage.getItem('pet_' + p.id) === '1' || p.owned; });
  leaderboard = JSON.parse(localStorage.getItem('leaderboard') || '[]');
}
loadProgress();

// --- DOM helpers ---
const $score = document.getElementById('score'); // span с текстом "Score: X"
const $coins = document.getElementById('coins');
const $achievement = document.getElementById('achievement');
function updateUI() {
  if ($score) $score.textContent = 'Score: ' + score;
  if ($coins) $coins.textContent = 'Coins: ' + coins;
}
function showToast(text, ms=2500) {
  if (!$achievement) return;
  $achievement.textContent = text;
  $achievement.classList.remove('hidden');
  setTimeout(()=> $achievement.classList.add('show'), 10);
  setTimeout(()=> $achievement.classList.remove('show'), ms);
  setTimeout(()=> $achievement.classList.add('hidden'), ms + 350);
}

// --- Input ---
document.addEventListener('keydown', (e) => {
  // admin combo collector
  adminInput.push(e.code);
  if (adminInput.length > adminCombo.length) adminInput.shift();
  if (adminCombo.every((k,i)=>k===adminInput[i])) openMenu('adminPanel');

  if ((e.code === 'Space' || e.code === 'ArrowUp') && gameActive && !gamePaused) {
    e.preventDefault();
    playerJump();
  }
  // Escape closes menus
  if (e.code === 'Escape') {
    // close all menus if any open, else pause
    const anyOpen = document.querySelectorAll('.menu:not(.hidden)').length;
    if (anyOpen) closeAllMenus();
    else { gamePaused = true; openMenu('mainMenu'); }
  }
});

// Touch to jump
canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (gameActive && !gamePaused) playerJump();
});

// --- Player functions ---
function playerJump() {
  player.dy = player.jumpPower;
  spawnTrail();
}

function spawnTrail() {
  for (let i=0;i<6;i++){
    particles.push({
      x: player.x - Math.random()*8,
      y: player.y + player.size * Math.random(),
      dx: -1 - Math.random()*1.5,
      dy: (Math.random()-0.5)*1,
      life: 20 + Math.random()*30,
      size: 4 + Math.random()*6,
      color: '#ffffff'
    });
  }
}

// --- Objects spawn/update/render ---
// Rect intersection (supports objects with w/h or size) — FIXED
  function rectIntersect(a,b) {
    const aw = a.w || a.size || a.width || 0;
    const ah = a.h || a.size || a.height || 0; // <- исправлено
    const bw = b.w || b.size || b.width || 0;
    const bh = b.h || b.size || b.height || 0; // <- исправлено
    return !(a.x + aw < b.x || a.x > b.x + bw || a.y + ah < b.y || a.y > b.y + bh);
  }

  // Препятствия сверху/снизу + иногда пара с зазором (как "трубы")
  function spawnObstacle() {
    const speed = obstacleSpeed; // вместо жесткой 6
    const r = Math.random();
    const minH = 40;
    const minGap = Math.max(player.size + 12, 120); // гарантируем проход для игрока
    // если экран слишком низкий — ограничим варианты
    const maxGapPossible = Math.max(0, canvas.height - 2 * minH);

    const spawnX = canvas.width + 20; // координата появления всех новых препятствий

    if (r < 0.6) {
      // одиночное препятствие: сверху или снизу, не перекрывающее весь экран
      const fromTop = Math.random() < 0.5;
      // ограничение высоты так, чтобы остался хотя бы minGap
      const maxH = Math.max(minH, canvas.height - minGap - minH);
      const h = Math.max(minH, Math.min(40 + Math.random() * (Math.max(0, maxH - 40)), maxH));
      const y = fromTop ? 0 : canvas.height - h;
      obstacles.push({ x: spawnX, y, w: 40, h, speed, anim: 0 });
      lastObstacleX = spawnX;
    } else {
      // пара препятствий с зазором
      if (maxGapPossible < minGap) {
        // места для пары нет — падать обратно к одиночному безопасному препятствию
        const fromTop = Math.random() < 0.5;
        const maxH = Math.max(minH, canvas.height - minGap - minH);
        const h = Math.max(minH, Math.min(40 + Math.random() * (Math.max(0, maxH - 40)), maxH));
        const y = fromTop ? 0 : canvas.height - h;
        obstacles.push({ x: spawnX, y, w: 40, h, speed, anim: 0 });
        lastObstacleX = spawnX;
        return;
      }

      // выберем gap в допустимых пределах (обеспечиваем minGap <= gap <= maxGapPossible)
      let gap = 140 + Math.random() * 80; // 140-220
      gap = Math.min(Math.max(gap, minGap), maxGapPossible);

      // распределим высоты так, чтобы topH >= minH и bottomH >= minH
      const availableForTops = canvas.height - gap - 2 * minH;
      const topH = minH + Math.floor((availableForTops > 0 ? Math.random() * availableForTops : 0));
      const bottomH = canvas.height - gap - topH;

      // добавляем верхнее и нижнее препятствия на одной X-позиции
      obstacles.push({ x: spawnX, y: 0, w: 40, h: topH, speed, anim: 0 });
      obstacles.push({ x: spawnX, y: canvas.height - bottomH, w: 40, h: bottomH, speed, anim: 0 });
      lastObstacleX = spawnX;
    }
  }
function spawnCoin() {
  coinsArray.push({ x: canvas.width + 20, y: 40 + Math.random()*(canvas.height-120), size: 16, t: Math.random()*Math.PI*2, speed:5 });
}
function spawnBoss() {
  boss = { x: canvas.width + 160, y: 80 + Math.random()*(canvas.height-200), size: 100, dx: -2.5, dy: 1.6, wob: 0 };
  bossActive = true;
}

// Particles update
function updateParticles(dt) {
  for (let i = particles.length-1; i>=0; i--) {
    const p = particles[i];
    // apply gravity if set (для конфетти)
    if (p.g) p.dy += p.g * (dt*60);
    p.x += p.dx * (dt*60);
    p.y += p.dy * (dt*60);
    p.life -= 1;
    p.size *= 0.995;
    if (p.life <= 0) particles.splice(i,1);
  }
}

// ЗАМЕНА: улучшенный spawnObstacle с гарантиями прохода и проверкой плотности спавна
function spawnObstacle() {
  const speed = obstacleSpeed; // вместо жесткой 6
  const r = Math.random();
  const minH = 40;
  const minGap = Math.max(player.size + 12, 120); // гарантируем проход для игрока
  // если экран слишком низкий — ограничим варианты
  const maxGapPossible = Math.max(0, canvas.height - 2 * minH);

  const spawnX = canvas.width + 20; // координата появления всех новых препятствий

  if (r < 0.6) {
    // одиночное препятствие: сверху или снизу, не перекрывающее весь экран
    const fromTop = Math.random() < 0.5;
    // ограничение высоты так, чтобы остался хотя бы minGap
    const maxH = Math.max(minH, canvas.height - minGap - minH);
    const h = Math.max(minH, Math.min(40 + Math.random() * (Math.max(0, maxH - 40)), maxH));
    const y = fromTop ? 0 : canvas.height - h;
    obstacles.push({ x: spawnX, y, w: 40, h, speed, anim: 0 });
    lastObstacleX = spawnX;
  } else {
    // пара препятствий с зазором
    if (maxGapPossible < minGap) {
      // места для пары нет — падать обратно к одиночному безопасному препятствию
      const fromTop = Math.random() < 0.5;
      const maxH = Math.max(minH, canvas.height - minGap - minH);
      const h = Math.max(minH, Math.min(40 + Math.random() * (Math.max(0, maxH - 40)), maxH));
      const y = fromTop ? 0 : canvas.height - h;
      obstacles.push({ x: spawnX, y, w: 40, h, speed, anim: 0 });
      lastObstacleX = spawnX;
      return;
    }

    // выберем gap в допустимых пределах (обеспечиваем minGap <= gap <= maxGapPossible)
    let gap = 140 + Math.random() * 80; // 140-220
    gap = Math.min(Math.max(gap, minGap), maxGapPossible);

    // распределим высоты так, чтобы topH >= minH и bottomH >= minH
    const availableForTops = canvas.height - gap - 2 * minH;
    const topH = minH + Math.floor((availableForTops > 0 ? Math.random() * availableForTops : 0));
    const bottomH = canvas.height - gap - topH;

    // добавляем верхнее и нижнее препятствия на одной X-позиции
    obstacles.push({ x: spawnX, y: 0, w: 40, h: topH, speed, anim: 0 });
    obstacles.push({ x: spawnX, y: canvas.height - bottomH, w: 40, h: bottomH, speed, anim: 0 });
    lastObstacleX = spawnX;
  }
}
function spawnCoin() {
  coinsArray.push({ x: canvas.width + 20, y: 40 + Math.random()*(canvas.height-120), size: 16, t: Math.random()*Math.PI*2, speed:5 });
}
function spawnBoss() {
  boss = { x: canvas.width + 160, y: 80 + Math.random()*(canvas.height-200), size: 100, dx: -2.5, dy: 1.6, wob: 0 };
  bossActive = true;
}

// Particles update
function updateParticles(dt) {
  for (let i = particles.length-1; i>=0; i--) {
    const p = particles[i];
    // apply gravity if set (для конфетти)
    if (p.g) p.dy += p.g * (dt*60);
    p.x += p.dx * (dt*60);
    p.y += p.dy * (dt*60);
    p.life -= 1;
    p.size *= 0.995;
    if (p.life <= 0) particles.splice(i,1);
  }
}

// ЗАМЕНА: единая и корректная реализация rectIntersect (убираем дубли)
function rectIntersect(a, b) {
  const aw = a.w || a.size || a.width || 0;
  const ah = a.h || a.size || a.height || 0;
  const bw = b.w || b.size || b.width || 0;
  const bh = b.h || b.size || b.height || 0;
  return !(a.x + aw <= b.x || a.x >= b.x + bw || a.y + ah <= b.y || a.y >= b.y + bh);
}

// --- Game update & render loop (single rAF loop) ---
function update(dt) {
  frameCount++;
  // physics player
  player.dy += player.gravity * dt * 60;
  player.y += player.dy * dt * 60;
  if (player.y + player.size > canvas.height) { player.y = canvas.height - player.size; player.dy = 0; }
  if (player.y < 0) { player.y = 0; player.dy = 0; }

  // spawn logic (probability per frame scaled by dt)
  // spawn with cooldown + random chance to avoid "только в начале"
  spawnTimer += dt;
  if (spawnTimer >= spawnCooldown && Math.random() < 0.02 * dt * 60) {
    spawnObstacle();
    spawnTimer = 0;
  }
  if (Math.random() < 0.015 * dt * 60) spawnCoin();

  // update obstacles
  for (let i = obstacles.length-1; i>=0; i--) {
    const o = obstacles[i];
    o.x -= o.speed * (dt*60);
    o.anim += 0.1;
    if (o.x + o.w < -50) obstacles.splice(i,1);

    // NEAR MISS detection (one-time per obstacle)
    const playerCenterX = player.x + player.size/2;
    const obsCenterX = o.x + (o.w||0)/2;
    if (!o._nearMiss && obsCenterX > playerCenterX && Math.abs(obsCenterX - playerCenterX) < 40) {
      o._nearMiss = true;
      // убираем slow‑motion — оставим только уведомление/звук
      showToast('Close call!', 800);
      playSound('close');
    }

    // collision
    if (!player.immortal && rectIntersect({x:player.x,y:player.y,size:player.size}, {x:o.x,y:o.y,w:o.w,h:o.h})) {
      playSound('die');
      onPlayerDie();
    }
  }

  // update coins
  for (let i = coinsArray.length-1; i>=0; i--) {
    const c = coinsArray[i];
    c.x -= c.speed * (dt*60);
    c.t += 0.15;
    if (c.x + c.size < -10) coinsArray.splice(i,1);
    if (rectIntersect({x:player.x,y:player.y,size:player.size},{x:c.x,y:c.y,size:c.size})) {
      coins += 10;
      playSound('coin');
      // particle burst
      for (let k=0;k<10;k++) {
        particles.push({
          x: c.x + c.size/2, y: c.y + c.size/2,
          dx: (Math.random()-0.5)*3, dy: (Math.random()-0.5)*3, life: 15 + Math.random()*20, size: 3 + Math.random()*4, color: '#ffd54a'
        });
      }
      // combo logic
      coinCombo += 1;
      comboTimer = comboTimeout;
      if (coinCombo > 1) showToast(`Combo x${coinCombo}!`, 700);
      coinsArray.splice(i,1);
      saveProgress();
      updateUI();
    }
  }

  // boss logic
  if (score > 0 && score - lastBossScore >= 1000 && !bossActive) {
    spawnBoss(); lastBossScore = score;
  }
  if (bossActive && boss) {
    boss.x += boss.dx * (dt*60);
    boss.y += boss.dy * (dt*60);
    boss.wob += 0.1;
    if (boss.y < 30 || boss.y + boss.size > canvas.height - 30) boss.dy *= -1;
    if (!player.immortal && rectIntersect({x:player.x,y:player.y,size:player.size},{x:boss.x,y:boss.y,size:boss.size})) {
      onPlayerDie();
    }
    // pass boss
    if (player.x > boss.x + boss.size) {
      // award first unowned skin
      let given = false;
      for (const s of skins) {
        if (!s.owned) { s.owned = true; player.skin = s.id; saveProgress(); showToast(`Boss reward: ${s.name}`); given = true; break; }
      }
      if (!given) showToast('Boss passed!');
      bossActive = false; boss = null;
    }
  }

  // update particles
  updateParticles(dt);

  // score accumulation (use dt so closing menu won't add one)
  accumScore += dt * 60; // roughly +1 per frame at 60fps
  if (accumScore >= 1) {
    const add = Math.floor(accumScore);
    score += add;
    accumScore -= add;
    // milestone: каждые 500 очков показываем конфетти
    if (score >= 500 && score - lastConfettiScore >= 500) {
      spawnConfetti(player.x + player.size/2, Math.max(80, player.y + player.size/2), 80);
      lastConfettiScore = score;
    }
  }

  // combo timer tick (по реальному dt)
  if (comboTimer > 0) {
    comboTimer -= dt;
    if (comboTimer <= 0) { coinCombo = 0; comboTimer = 0; }
  }
}

function render() {
  // background
  const g = ctx.createLinearGradient(0,0,0,canvas.height);
  g.addColorStop(0, '#071127');
  g.addColorStop(1, '#0f2540');
  ctx.fillStyle = g;
  ctx.fillRect(0,0,canvas.width,canvas.height);

  // parallax lines
  ctx.save(); ctx.globalAlpha = 0.06; ctx.strokeStyle = '#ffffff';
  for (let x=0; x < canvas.width; x += 120) {
    ctx.beginPath();
    ctx.moveTo(x + (frameCount%120), 0);
    ctx.lineTo(x - (frameCount%120), canvas.height);
    ctx.stroke();
  }
  ctx.restore();

  // coins (glow)
  coinsArray.forEach(c=>{
    const glow = 8 + Math.sin(c.t) * 3;
    const grd = ctx.createRadialGradient(c.x+8,c.y+8,0,c.x+8,c.y+8,glow+6);
    grd.addColorStop(0,'rgba(255,255,150,0.95)');
    grd.addColorStop(1,'rgba(255,255,150,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(c.x - glow/2, c.y - glow/2, c.size + glow, c.size + glow);
    ctx.fillStyle = '#ffd54a';
    roundRect(ctx, c.x, c.y, c.size, c.size, 4, true, false);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillRect(c.x + 2, c.y + 2, 4, 6);
  });

  // obstacles
  obstacles.forEach(o=>{
    const offset = Math.sin(o.anim) * 4;
    ctx.fillStyle = '#ff6b6b';
    roundRect(ctx, o.x, o.y - offset, o.w, o.h, 6, true, false);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(o.x + 6, o.y + 6 - offset, 6, 6);
  });

  // boss
  if (bossActive && boss) {
    ctx.save();
    ctx.translate(boss.x + boss.size/2, boss.y + boss.size/2);
    ctx.rotate(Math.sin(boss.wob)*0.04);
    ctx.fillStyle = '#9c27b0';
    roundRect(ctx, -boss.size/2, -boss.size/2, boss.size, boss.size, 12, true, false);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, -10, 8, 0, Math.PI*2); ctx.fill();
    ctx.restore();
  }

  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(player.x + player.size/2, canvas.height - 8, player.size*0.6, 8, 0, 0, Math.PI*2); ctx.fill();

  // particles
  particles.forEach(p=>{
    ctx.fillStyle = p.color || '#fff';
    ctx.globalAlpha = Math.max(0, p.life/40);
    roundRect(ctx, p.x, p.y, p.size, p.size, 50, true, false);
    ctx.globalAlpha = 1;
  });

  // active pet behind player
  if (activePet) {
    ctx.fillStyle = activePet.color || '#ffd54a';
    roundRect(ctx, player.x - 28, player.y + 10, 20, 20, 6, true, false);
  }

  // player (skin)
  const bob = Math.sin(frameCount/6) * 2;
  const skinColor = skins[player.skin] ? (skins[player.skin].color || `hsl(${(player.skin*18)%360},70%,50%)`) : '#00ffff';
  ctx.fillStyle = skinColor;
  roundRect(ctx, player.x, player.y + bob, player.size, player.size, 8, true, false);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(player.x + 6, player.y + 6 + bob, player.size/3, player.size/4);
}

// rounded rect helper
function roundRect(ctx,x,y,w,h,r,fill=true,stroke=true){
  if(w<2*r) r=w/2; if(h<2*r) r=h/2;
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
  if(fill) ctx.fill();
  if(stroke) ctx.stroke();
}

// main RAF loop (always running)
function rafLoop(ts) {
  if (!lastTime) lastTime = ts;
  const rawDt = Math.min(0.033, (ts - lastTime) / 1000); // реальное dt
  lastTime = ts;

  // removed slowTimer/timeScale handling

  const dt = rawDt; // больше не масштабируем по timeScale

  if (!gamePaused && gameActive) {
    update(dt);
  }
  render();
  updateUI();

  requestAnimationFrame(rafLoop);
}
// Запуск рендера только когда canvas/context инициализированы
if (ctx) {
  requestAnimationFrame(rafLoop);
} else {
  window.addEventListener('DOMContentLoaded', () => {
    canvas = document.getElementById('game');
    if (!canvas) { console.error('Canvas element with id="game" not found'); return; }
    ctx = canvas.getContext('2d');
    resize();
    requestAnimationFrame(rafLoop);
  }, { once: true });
}

// --- Game controls: start/restart/pause/menus ---
function startGame() {
  // reset if starting fresh
  if (!gameActive) {
    score = 0; accumScore = 0;
    obstacles = []; coinsArray = []; particles = []; boss = null; bossActive = false; lastBossScore = 0;
    player.y = canvas.height/2; player.dy = 0;
  }
  gameActive = true;
  gamePaused = false;
  document.getElementById('ui')?.classList.remove('hidden');
  closeAllMenus();
  showToast('Game started', 800);
}

function restartGame() {
  score = 0; accumScore = 0;
  obstacles = []; coinsArray = []; particles = []; boss = null; bossActive = false; lastBossScore = 0;
  player.y = canvas.height/2; player.dy = 0;
  gamePaused = false;
  gameActive = true;
  updateUI();
  showToast('Restarted', 800);
  closeAllMenus();
}

function onPlayerDie(){
  gamePaused = true;
  gameActive = false;
  document.getElementById('finalScore') && (document.getElementById('finalScore').textContent = `Score: ${score}`);
  document.getElementById('gameOverScreen') && document.getElementById('gameOverScreen').classList.remove('hidden');
  // save leaderboard
  leaderboard.push({ name: playerName, score });
  leaderboard.sort((a,b)=>b.score-a.score);
  leaderboard = leaderboard.slice(0, 50);
  localStorage.setItem('leaderboard', JSON.stringify(leaderboard));
  saveProgress();
}

// --- Menus wiring (IDs from your HTML) ---
function openMenu(id) {
  // если это админка — проверяем пароль
  if (id === 'adminPanel') {
    if (!checkAdminAccess()) return; // отменяем открытие
  }

  closeAllMenus(false);
  const el = document.getElementById(id);
  if (el) { el.classList.remove('hidden'); }
  // ...existing code...
  if (id === 'shop') renderShop();
  if (id === 'inventory') renderInventory();
  if (id === 'leaderboardDiv') renderLeaderboard();

  // admin panel: привязать кнопку очистки таблицы (без дублирования обработчиков)
  if (id === 'adminPanel') {
    const clearBtn = document.getElementById('clearLeaderboardBtn');
    if (clearBtn) {
      // заменим кнопку на клон, чтобы убрать старые слушатели, затем повесим новый
      const clone = clearBtn.cloneNode(true);
      clearBtn.parentNode.replaceChild(clone, clearBtn);
      clone.addEventListener('click', () => {
        leaderboard = [];
        localStorage.setItem('leaderboard', JSON.stringify(leaderboard));
        renderLeaderboard();
        saveProgress();
        showToast('Таблица лидеров очищена');
      });
    }
  }
}
function closeMenu(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
  // resume only if no other menu open and gameActive true
  const anyOpen = document.querySelectorAll('.menu:not(.hidden)').length;
  if (!anyOpen && gameActive) gamePaused = false;
}
function closeAllMenus(start=false) {
  document.querySelectorAll('.menu').forEach(m => m.classList.add('hidden'));
  if (start && gameActive) gamePaused = false;
}

// buttons wiring (safe-checks)
document.getElementById('menuButton')?.addEventListener('click', ()=> openMenu('mainMenu'));
document.getElementById('startBtn')?.addEventListener('click', ()=> startGame());
document.getElementById('restartBtn')?.addEventListener('click', ()=> { document.getElementById('gameOverScreen')?.classList.add('hidden'); restartGame(); });
document.getElementById('shopBtn')?.addEventListener('click', ()=> openMenu('shop'));
document.getElementById('inventoryBtn')?.addEventListener('click', ()=> openMenu('inventory'));
document.getElementById('settingsBtn')?.addEventListener('click', ()=> openMenu('settings'));
document.getElementById('leaderboardBtn')?.addEventListener('click', ()=> openMenu('leaderboardDiv'));

// class .closeMenu
document.querySelectorAll('.closeMenu').forEach(b => b.addEventListener('click', (ev) => {
  const menu = ev.target.closest('.menu');
  if (menu) {
    menu.classList.add('hidden');
    const anyOpen = document.querySelectorAll('.menu:not(.hidden)').length;
    if (!anyOpen && gameActive) gamePaused = false;
  }
}));

// --- Shop & Inventory ---
function renderShop() {
  const skinDiv = document.getElementById('skinShop');
  const petDiv = document.getElementById('petShop');
  if (skinDiv) {
    skinDiv.innerHTML = '';
    skins.forEach(s=>{
      const btn = document.createElement('button');
      btn.textContent = s.name + (s.owned ? ' (Owned)' : ' — 100');
      btn.disabled = s.owned || coins < 100;
      btn.onclick = ()=> {
        if (!s.owned && coins >= 100) {
          coins -= 100; s.owned = true; player.skin = s.id; saveProgress(); updateUI(); renderShop(); renderInventory(); showToast(`Bought ${s.name}`);
        }
      };
      skinDiv.appendChild(btn);
    });
  }
  if (petDiv) {
    petDiv.innerHTML = '';
    pets.forEach(p=>{
      const btn = document.createElement('button');
      btn.textContent = p.name + (p.owned ? ' (Owned)' : ` — ${p.cost}`);
      btn.disabled = p.owned || coins < p.cost;
      btn.onclick = ()=> {
        if (!p.owned && coins >= p.cost) {
          coins -= p.cost; p.owned = true; activePet = p; saveProgress(); updateUI(); renderShop(); renderInventory(); showToast(`Bought ${p.name}`);
        }
      };
      petDiv.appendChild(btn);
    });
  }
}

function renderInventory() {
  const skinDiv = document.getElementById('skinInventory');
  const petDiv = document.getElementById('petInventory');
  if (skinDiv) {
    skinDiv.innerHTML = '';
    skins.forEach(s => {
      if (s.owned) {
        const b = document.createElement('button');
        b.textContent = s.name + (player.skin === s.id ? ' (Equipped)' : '');
        b.onclick = ()=> { player.skin = s.id; saveProgress(); renderInventory(); showToast(`Equipped ${s.name}`); };
        skinDiv.appendChild(b);
      }
    });
  }
  if (petDiv) {
    petDiv.innerHTML = '';
    pets.forEach(p => {
      if (p.owned) {
        const b = document.createElement('button');
        b.textContent = p.name + (activePet && activePet.id === p.id ? ' (Equipped)' : '');
        b.onclick = ()=> { activePet = p; saveProgress(); renderInventory(); showToast(`Equipped ${p.name}`); };
        petDiv.appendChild(b);
      }
    });
  }
}

// --- Leaderboard ---
function renderLeaderboard() {
  const list = document.getElementById('leaderList');
  if (!list) return;
  list.innerHTML = '';
  leaderboard.sort((a,b)=>b.score - a.score).slice(0,10).forEach(r=>{
    const li = document.createElement('li');
    li.textContent = `${r.name}: ${r.score}`;
    list.appendChild(li);
  });
}

// --- Admin panel wiring ---
document.getElementById('setCoinsBtn')?.addEventListener('click', ()=>{
  const v = parseInt(document.getElementById('adminCoins')?.value || '0');
  coins = v; saveProgress(); updateUI(); showToast(`Coins = ${coins}`);
});
document.getElementById('setScoreBtn')?.addEventListener('click', ()=>{
  const v = parseInt(document.getElementById('adminScore')?.value || '0');
  score = v; updateUI(); showToast(`Score = ${score}`);
});
document.getElementById('givePetBtn')?.addEventListener('click', ()=>{
  const id = parseInt(document.getElementById('adminPet')?.value || '0');
  if (pets[id]) { pets[id].owned = true; activePet = pets[id]; saveProgress(); renderShop(); renderInventory(); showToast(`Pet given: ${pets[id].name}`); }
});
document.getElementById('giveSkinBtn')?.addEventListener('click', ()=>{
  const id = parseInt(document.getElementById('adminSkin')?.value || '0');
  if (skins[id]) { skins[id].owned = true; player.skin = id; saveProgress(); renderShop(); renderInventory(); showToast(`Skin given: ${skins[id].name}`); }
});
document.getElementById('toggleImmortalBtn')?.addEventListener('click', ()=>{
  player.immortal = !player.immortal; showToast('Immortal: ' + player.immortal);
});
document.getElementById('clearLeaderboardBtn')?.addEventListener('click', ()=>{
  leaderboard = [];
  localStorage.setItem('leaderboard', JSON.stringify(leaderboard));
  saveProgress();
  renderLeaderboard();
  showToast('Leaderboard cleared');
});
// добавим кнопку ручного триггера конфетти (если кнопка есть в HTML)
document.getElementById('triggerConfettiBtn')?.addEventListener('click', ()=>{
  spawnConfetti(canvas.width/2, canvas.height/2, 140);
});

// Новые админ-элементы: установка скорости препятствий
document.getElementById('setObstacleSpeedBtn')?.addEventListener('click', ()=>{
  const v = parseFloat(document.getElementById('adminObstacleSpeed')?.value || String(obstacleSpeed));
  if (isNaN(v)) return showToast('Invalid speed');
  obstacleSpeed = Math.max(1, Math.min(40, v));
  // обновим уже существующие препятствия и боса
  obstacles.forEach(o => o.speed = obstacleSpeed);
  if (boss) boss.dx = -Math.sign(boss.dx) * Math.max(1, obstacleSpeed * 0.4);
  showToast(`Obstacle speed = ${obstacleSpeed}`);
});

// Админ: изменение размера игрока
document.getElementById('setPlayerSizeBtn')?.addEventListener('click', ()=>{
  const v = parseInt(document.getElementById('adminPlayerSize')?.value || String(player.size));
  if (isNaN(v)) return showToast('Invalid size');
  const minSize = 24;
  const maxSize = Math.floor(canvas.height * 0.6);
  const newSize = Math.max(minSize, Math.min(maxSize, v));
  player.size = newSize;
  // скорректируем позицию игрока, чтобы не вылезал за экран
  if (player.y + player.size > canvas.height) player.y = canvas.height - player.size;
  showToast(`Player size = ${player.size}`);
});

// при загрузке страницы — заполнить поля админки (если они есть)
const speedInput = document.getElementById('adminObstacleSpeed');
if (speedInput) speedInput.value = String(obstacleSpeed);
const sizeInput = document.getElementById('adminPlayerSize');
if (sizeInput) sizeInput.value = String(player.size);

// добавлено: генератор конфетти (чтобы вызовы spawnConfetti не падали)
function spawnConfetti(x, y, count = 60) {
  for (let i = 0; i < count; i++) {
    particles.push({
      x: x + (Math.random() - 0.5) * 40,
      y: y + (Math.random() - 0.5) * 40,
      dx: (Math.random() - 0.5) * 6,
      dy: -2 - Math.random() * 6,
      g: 0.15 + Math.random() * 0.25,
      life: 40 + Math.floor(Math.random() * 80),
      size: 6 + Math.random() * 8,
      color: confettiColors[Math.floor(Math.random() * confettiColors.length)]
    });
  }
  // небольшой тост для фидбека
  showToast('Ура — конфетти!', 1200);
}

// --- Save periodically ---
setInterval(()=> { saveProgress(); localStorage.setItem('leaderboard', JSON.stringify(leaderboard)); }, 5000);

// --- small helpers ---
function saveProgress() {
  // store essential info
  localStorage.setItem('coins', String(coins));
  localStorage.setItem('playerSkin', String(player.skin));
  localStorage.setItem('activePet', JSON.stringify(activePet));
  skins.forEach(s => localStorage.setItem('skin_' + s.id, s.owned ? '1' : '0'));
  pets.forEach(p => localStorage.setItem('pet_' + p.id, p.owned ? '1' : '0'));
  localStorage.setItem('leaderboard', JSON.stringify(leaderboard.slice(0,50)));
}
function loadAllProgress() {
  coins = parseInt(localStorage.getItem('coins') || '0');
  const ps = localStorage.getItem('playerSkin'); if (ps !== null) player.skin = parseInt(ps);
  const active = localStorage.getItem('activePet'); if (active && active !== 'null') activePet = JSON.parse(active);
  skins.forEach(s => s.owned = localStorage.getItem('skin_' + s.id) === '1' || s.owned);
  pets.forEach(p => p.owned = localStorage.getItem('pet_' + p.id) === '1' || p.owned);
  leaderboard = JSON.parse(localStorage.getItem('leaderboard') || '[]');
}
loadAllProgress(); renderShop(); renderInventory(); renderLeaderboard(); updateUI();

// --- Debug exposure (optional) ---
window._cubeGame = {
  startGame, restartGame, giveCoins: (n)=>{ coins += n; updateUI(); saveProgress(); }, data: ()=>({score,coins,skins,pets})
};

// --- Initial: show menu ---
openMenu('mainMenu');

// добавлено: простой WebAudio синтезатор для эффектов
function playSound(name) {
  if (!audioEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.connect(g);
    g.connect(audioCtx.destination);
    switch (name) {
      case 'coin': o.type='sine'; o.frequency.setValueAtTime(900, t); g.gain.setValueAtTime(0.12, t); o.frequency.exponentialRampToValueAtTime(700, t+0.12); g.gain.exponentialRampToValueAtTime(0.001, t+0.18); o.start(t); o.stop(t+0.18); break;
      case 'confetti': o.type='triangle'; o.frequency.setValueAtTime(600, t); g.gain.setValueAtTime(0.14, t); o.frequency.exponentialRampToValueAtTime(400, t+0.25); g.gain.exponentialRampToValueAtTime(0.001, t+0.4); o.start(t); o.stop(t+0.4); break;
      case 'die': o.type='sawtooth'; o.frequency.setValueAtTime(220, t); g.gain.setValueAtTime(0.18, t); o.frequency.exponentialRampToValueAtTime(60, t+0.5); g.gain.exponentialRampToValueAtTime(0.001, t+0.6); o.start(t); o.stop(t+0.6); break;
      case 'close': o.type='square'; o.frequency.setValueAtTime(1200, t); g.gain.setValueAtTime(0.08, t); o.frequency.exponentialRampToValueAtTime(800, t+0.12); g.gain.exponentialRampToValueAtTime(0.001, t+0.18); o.start(t); o.stop(t+0.18); break;
      default: o.type='sine'; o.frequency.setValueAtTime(440, t); g.gain.setValueAtTime(0.06, t); o.start(t); o.stop(t+0.1);
    }
  } catch(e){ /* старые браузеры — молча */ }
}

// переключатель звука (если есть кнопка в HTML)
document.getElementById('toggleSoundBtn')?.addEventListener('click', ()=>{
  audioEnabled = !audioEnabled;
  showToast('Sound: ' + (audioEnabled ? 'On' : 'Off'), 900);
});

// admin: простой пароль — замените на свой
const adminPassword = 'changeme123';

// проверка доступа к админке (prompt + флаг в localStorage)
function checkAdminAccess() {
  // Всегда запрашиваем пароль (убираем авто‑вход по localStorage)
  const p = prompt('Введите пароль администратора:');
  if (p === adminPassword) {
    try { localStorage.setItem('isAdmin','1'); } catch(e){}
    showToast('Admin mode enabled', 900);
    return true;
  }
  showToast('Доступ запрещён', 900);
  return false;
}

// logout admin button handler (очищает сессию админа)
function logoutAdmin() {
  try { localStorage.removeItem('isAdmin'); } catch(e){}
  showToast('Admin logged out', 900);
  // автоматически закроем админку
  closeMenu('adminPanel');
}
// safe attach (вставляется и если DOM уже загружён)
document.getElementById('logoutAdminBtn')?.addEventListener('click', logoutAdmin);

// показать имя игрока в меню (если элемент есть)
const playerNameDisplay = document.getElementById('playerNameDisplay');
if (playerNameDisplay) {
  playerNameDisplay.textContent = playerName;
  playerNameDisplay.classList.remove('hidden');
}

// Mobile controls (on-screen buttons + swipe) for phones
function setupMobileControls() {
  if (document.getElementById('mobileControls')) return;

  const mc = document.createElement('div');
  mc.id = 'mobileControls';
  mc.style.position = 'fixed';
  mc.style.right = '14px';
  mc.style.bottom = '18px';
  mc.style.zIndex = '9999';
  mc.style.display = 'flex';
  mc.style.flexDirection = 'column';
  mc.style.gap = '10px';
  mc.style.alignItems = 'center';
  mc.style.pointerEvents = 'auto';

  const jump = document.createElement('button');
  jump.id = 'jumpBtn';
  jump.type = 'button';
  jump.textContent = '⬆';
  jump.style.width = '72px';
  jump.style.height = '72px';
  jump.style.borderRadius = '999px';
  jump.style.fontSize = '28px';
  jump.style.display = 'flex';
  jump.style.alignItems = 'center';
  jump.style.justifyContent = 'center';
  jump.style.boxShadow = '0 6px 18px rgba(0,0,0,0.35)';
  jump.style.background = 'linear-gradient(180deg,#fff,#ffd76b)';
  jump.style.border = 'none';
  jump.style.cursor = 'pointer';

  const menu = document.createElement('button');
  menu.id = 'mobileMenuBtn';
  menu.type = 'button';
  menu.textContent = '≡';
  menu.style.width = '44px';
  menu.style.height = '44px';
  menu.style.borderRadius = '10px';
  menu.style.fontSize = '18px';
  menu.style.boxShadow = '0 6px 14px rgba(0,0,0,0.25)';
  menu.style.background = 'linear-gradient(180deg,#fff,#cdeaff)';
  menu.style.border = 'none';
  menu.style.cursor = 'pointer';

  mc.appendChild(jump);
  mc.appendChild(menu);
  document.body.appendChild(mc);

  const doJump = () => {
    if (!gameActive) startGame();
    else if (!gamePaused) playerJump();
  };

  // touch and mouse support for the jump button
  jump.addEventListener('touchstart', (e) => { e.preventDefault(); doJump(); }, { passive: false });
  jump.addEventListener('mousedown', (e) => { e.preventDefault(); doJump(); });

  // menu button opens main menu
  menu.addEventListener('click', () => openMenu('mainMenu'));

  // swipe up anywhere -> jump
  let touchStartY = null, touchStartT = 0;
  window.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches[0]) {
      touchStartY = e.touches[0].clientY;
      touchStartT = Date.now();
    }
  }, { passive: true });

  window.addEventListener('touchend', (e) => {
    if (touchStartY === null) return;
    const touch = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : null;
    if (!touch) { touchStartY = null; return; }
    const dy = touch.clientY - touchStartY;
    const dt = Date.now() - touchStartT;
    // quick upward swipe
    if (dy < -30 && dt < 500) doJump();
    touchStartY = null;
  }, { passive: true });

  // optional: hide controls on desktop (small screens only)
  function updateMobileVisibility() {
    const isMobile = window.innerWidth <= 900 || ('ontouchstart' in window && window.innerWidth < 1200);
    mc.style.display = isMobile ? 'flex' : 'none';
  }
  window.addEventListener('resize', updateMobileVisibility);
  updateMobileVisibility();
}

// attach when DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupMobileControls, { once: true });
} else {
  setupMobileControls();
}

