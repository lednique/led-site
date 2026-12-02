import { useEffect, useRef } from "react";

/**
 * Лёгкий мелкий снегопад поверх сайта: хлопья падают сверху вниз,
 * долетают до нижнего края и остаются лежать внизу на 60 секунд,
 * после чего плавно тают и «рождается» новая хлопья сверху.
 * При старте прокручиваем 12 секунд физики «вперед» (warmup), чтобы снег
 * уже падал и лежал внизу с первой секунды, без ожидания накопления.
 * Canvas на весь экран, pointer-events: none — клики снег не ловит.
 */

const FLAKE_COUNT = 70; // немного и мелко — «лёгкий» снегопад
const STAY_MS = 60_000; // сколько лежит внизу
const FADE_MS = 1_200; // как быстро тает после срока
const WARMUP_S = 12; // сколько секунд физики прокручиваем при старте

type Flake = {
  x: number;
  y: number;
  r: number;
  vy: number; // скорость падения, px/сек
  amp: number; // размах горизонтального дрейфа
  freq: number; // скорость покачивания
  phase: number;
  alpha: number;
  landed: boolean;
  landedAt: number;
  groundY: number;
  groundX: number;
};

function spawnTop(width: number): Flake {
  const r = 0.6 + Math.random() * 1.2; // мелкие хлопья: 0.6–1.8px
  return {
    x: Math.random() * width,
    y: -4 - Math.random() * 60,
    r,
    vy: 14 + Math.random() * 26, // медленное «лёгкое» падение
    amp: 8 + Math.random() * 18,
    freq: 0.3 + Math.random() * 0.6,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.45 + Math.random() * 0.4,
    landed: false,
    landedAt: 0,
    groundY: 0,
    groundX: 0,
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

    const flakes: Flake[] = [];
    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Осевшие хлопья переезжают на новый нижний край и лежат заново:
      // иначе после ресайза окна линия снега остаётся на старой высоте.
      const bottom = height - 1;
      for (const f of flakes) {
        if (f.landed) {
          f.groundY = bottom - Math.random() * 4;
          f.landedAt = performance.now();
        }
      }
    };
    resize();
    window.addEventListener("resize", resize);

    for (let i = 0; i < FLAKE_COUNT; i += 1) {
      const f = spawnTop(width);
      flakes.push(f);
    }

    let raf = 0;
    let last = performance.now();

    // Один шаг симуляции: двигает хлопья, сажает на землю и рисует кадр.
    // Используется и для warmup (виртуальное время), и в реальном цикле.
    const advance = (dt: number, now: number) => {
      ctx.clearRect(0, 0, width, height);
      const bottom = height - 1;

      for (const f of flakes) {
        if (!f.landed) {
          f.y += f.vy * dt;
          f.x = f.x + Math.sin(now / 1000 * f.freq + f.phase) * f.amp * dt;
          // лёгкий снос ветром, чтобы падение не было строго вертикальным
          f.x += 6 * dt;
          if (f.y >= bottom) {
            f.landed = true;
            f.landedAt = now;
            f.groundX = f.x;
            f.groundY = bottom - Math.random() * 4; // небольшая «насыпь»
          } else if (f.x < -20 || f.x > width + 20) {
            Object.assign(f, spawnTop(width));
          }
        } else if (now - f.landedAt > STAY_MS + FADE_MS) {
          // срок лежания вышел — новая хлопья сверху
          Object.assign(f, spawnTop(width));
          continue;
        }

        let a = f.alpha;
        if (f.landed) {
          const over = now - f.landedAt - STAY_MS;
          if (over > 0) a *= Math.max(0, 1 - over / FADE_MS);
        }
        ctx.beginPath();
        ctx.arc(f.landed ? f.groundX : f.x, f.landed ? f.groundY : f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${a.toFixed(3)})`;
        ctx.fill();
      }
    };

    // Warmup: мгновенно прокручиваем WARMUP_S секунд физики на виртуальном
    // времени — часть хлопьев успевает упасть, и внизу сразу лежит снег.
    const start = performance.now();
    for (let t = 0; t < WARMUP_S; t += 0.1) {
      advance(0.1, start + t * 1000);
    }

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
    };
  }, [on]);

  if (!on) return null;
  return <canvas ref={canvasRef} className="snowfall-canvas" aria-hidden />;
}
