import { useEffect, useRef } from "react";

/**
 * Лёгкий мелкий снегопад поверх сайта:
 *  - хлопья падают сверху вниз непрерывно: при посадке сразу рождается новая
 *    хлопья сверху, поэтому падение никогда не «вымирает» (раньше осевшая
 *    снежинка занимала слот 60 секунд — снег постепенно останавливался);
 *  - упавшие хлопья остаются лежать внизу 60 секунд (отдельный «осадок»),
 *    затем плавно тают;
 *  - курсор разгоняет хлопья: рядом с ним они отлетают в сторону, как будто
 *    он гонит их движением по воздуху;
 *  - при старте (warmup) прокручиваем 60 секунд физики вперёд — снег сразу
 *    и падает, и лежит внизу, без ожидания накопления.
 * Canvas на весь экран, pointer-events: none — клики снег не ловит.
 */

const FLAKE_COUNT = 70; // сколько хлопьев одновременно падает
const STAY_MS = 60_000; // сколько лежит внизу
const FADE_MS = 1_200; // как быстро тает после срока
const WARMUP_S = 60; // сколько секунд физики прокручиваем при старте
const CURSOR_R = 90; // радиус влияния курсора, px
const CURSOR_PUSH = 900; // сила отталкивания от курсора, px/с²
const CURSOR_DRAG = 0.35; // какая доля скорости курсора передаётся хлопьям

type Flake = {
  x: number;
  y: number;
  vx: number; // горизонтальный разлёт (от курсора), px/с
  vyExtra: number; // вертикальный добавочный импульс, px/с
  r: number;
  vy: number; // базовая скорость падения, px/с
  amp: number; // размах горизонтального дрейфа
  freq: number; // скорость покачивания
  phase: number;
  alpha: number;
};

/** Упавшая хлопья-«осадок»: лежит внизу STAY_MS, потом тает. */
type Sediment = {
  x: number;
  offset: number; // высота над нижним краем, px (0–4)
  r: number;
  alpha: number;
  bornAt: number;
};

function spawnTop(width: number): Flake {
  const r = 0.6 + Math.random() * 1.2; // мелкие хлопья: 0.6–1.8px
  return {
    x: Math.random() * width,
    y: -4 - Math.random() * 60,
    vx: 0,
    vyExtra: 0,
    r,
    vy: 14 + Math.random() * 26, // медленное «лёгкое» падение
    amp: 8 + Math.random() * 18,
    freq: 0.3 + Math.random() * 0.6,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.45 + Math.random() * 0.4,
  };
}

export function Snowfall({ on }: { on: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!on) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = window.innerWidth;
    let height = window.innerHeight;
    // На мобильном (max-width: 799px) пола нет: снежинки падают и исчезают
    // внизу, ничего не накапливая (на десктопе — как раньше, с «полом»).
    const mq = window.matchMedia("(max-width: 799px)");
    let mobile = mq.matches;
    const syncMobile = () => {
      mobile = mq.matches;
    };
    mq.addEventListener("change", syncMobile);

    // Падающие хлопья — фиксированный пул, никогда не «заканчивается».
    const flakes: Flake[] = [];
    for (let i = 0; i < FLAKE_COUNT; i += 1) flakes.push(spawnTop(width));
    // Осадок внизу: пополняется посадками, тает через STAY_MS.
    const sediment: Sediment[] = [];

    // Положение и скорость курсора (в координатах вьюпорта = канваса).
    const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, lastT: 0 };
    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (pointer.lastT > 0) {
        const dt = Math.max((now - pointer.lastT) / 1000, 0.001);
        // сглаженная мгновенная скорость курсора
        pointer.vx = 0.7 * pointer.vx + 0.3 * ((e.clientX - pointer.x) / dt);
        pointer.vy = 0.7 * pointer.vy + 0.3 * ((e.clientY - pointer.y) / dt);
      }
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.lastT = now;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    // Один шаг симуляции: двигает хлопья, сажает их в осадок и рисует кадр.
    // Используется и для warmup (виртуальное время), и в реальном цикле.
    const advance = (dt: number, now: number) => {
      ctx.clearRect(0, 0, width, height);
      const bottom = height - 1;
      // скорость курсора затухает, если мышь перестала двигаться
      const pDrag = Math.exp(-4 * dt);
      pointer.vx *= pDrag;
      pointer.vy *= pDrag;

      // ——— падающие хлопья ———
      for (const f of flakes) {
        // отталкивание от курсора: чем ближе, тем сильнее
        const dx = f.x - pointer.x;
        const dy = f.y - pointer.y;
        const dist = Math.hypot(dx, dy);
        if (dist < CURSOR_R && dist > 0.001) {
          const k = 1 - dist / CURSOR_R;
          f.vx += (dx / dist) * k * CURSOR_PUSH * dt + pointer.vx * CURSOR_DRAG * k * dt;
          f.vyExtra += (dy / dist) * k * CURSOR_PUSH * dt + pointer.vy * CURSOR_DRAG * k * dt;
        }
        // импульсы затухают — хлопья снова продолжают спокойное падение
        const damp = Math.exp(-2.2 * dt);
        f.vx *= damp;
        f.vyExtra *= damp;

        f.y += (f.vy + f.vyExtra) * dt;
        f.x += f.vx * dt + Math.sin((now / 1000) * f.freq + f.phase) * f.amp * dt;
        // лёгкий снос ветром, чтобы падение не было строго вертикальным
        f.x += 6 * dt;

        if (f.y >= bottom) {
          // села → в осадок (кроме мобилы — там пол не копим); на её месте
          // сверху рождается новая хлопья
          if (!mobile) {
            sediment.push({
              x: f.x,
              offset: Math.random() * 4, // небольшая «насыпь»
              r: f.r,
              alpha: f.alpha,
              bornAt: now,
            });
          }
          Object.assign(f, spawnTop(width));
        } else if (f.x < -20 || f.x > width + 20) {
          Object.assign(f, spawnTop(width));
        }

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha.toFixed(3)})`;
        ctx.fill();
      }

      // ——— осадок внизу (лежит STAY_MS, потом тает) ———
      for (let i = sediment.length - 1; i >= 0; i -= 1) {
        const s = sediment[i];
        const age = now - s.bornAt;
        if (age > STAY_MS + FADE_MS) {
          sediment.splice(i, 1);
          continue;
        }
        let a = s.alpha;
        const over = age - STAY_MS;
        if (over > 0) a *= Math.max(0, 1 - over / FADE_MS);
        ctx.beginPath();
        ctx.arc(s.x, bottom - s.offset, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${a.toFixed(3)})`;
        ctx.fill();
      }
    };

    // Warmup: мгновенно прокручиваем WARMUP_S секунд физики на виртуальном
    // времени — внизу сразу лежит снег, в воздухе он уже падает.
    const start = performance.now();
    for (let t = 0; t < WARMUP_S; t += 0.1) {
      advance(0.1, start + t * 1000);
    }

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      advance(dt, now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      mq.removeEventListener("change", syncMobile);
    };
  }, [on]);

  if (!on) return null;
  return <canvas ref={canvasRef} className="snowfall-canvas" aria-hidden />;
}
