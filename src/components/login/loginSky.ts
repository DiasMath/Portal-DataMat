/**
 * Céu da home do site DataMat, adaptado para a área visual do login: estrelas
 * sutis (inclusive atrás do texto), andando bem devagar e piscando,
 * nebulosas fracas e estrelas cadentes de vez em quando, em qualquer parte do
 * hero e em direções variadas. Desenhado num <canvas>.
 *
 * Retorna controles para pausar (scroll, hero fora da tela) e encerrar.
 */
export function startSky(canvas: HTMLCanvasElement, still: boolean, density = 1) {
  const ctx = canvas.getContext("2d");
  const host = canvas.parentElement;
  if (!ctx || !host) return { pause: () => {}, stop: () => {}, setPointer: () => {}, clearPointer: () => {} };

  type Star = {
    x: number;
    y: number;
    r: number;
    a: number;
    speed: number;
    tw: number;
    warm: boolean;
  };
  let stars: Star[] = [];
  let w = 0;
  let h = 0;
  type Shot = {
    x: number;
    y: number;
    vx: number;
    vy: number;
    len: number;
    t: number;
  };
  let shots: Shot[] = [];
  let nextShot = performance.now() + 1500;
  let frame = 0;
  let paused = false;
  let pointerX = 0;
  let pointerY = 0;
  let pointerTarget = 0;
  let pointerStrength = 0;

  const seed = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = host.clientWidth;
    h = host.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stars = Array.from({ length: Math.round(((w * h) / 5200) * density) }, () => {
      const depth = Math.random();
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        r: 0.3 + depth * 1.1,
        a: 0.15 + depth * 0.4,
        speed: 0.01 + depth * 0.045,
        tw: Math.random() * Math.PI * 2,
        warm: Math.random() < 0.18,
      };
    });
    // um pouco mais de estrelas embaixo do texto (canto inferior esquerdo), bem fracas
    const extra = Math.round(((w * 0.55 * h * 0.4) / 9000) * density);
    for (let i = 0; i < extra; i++) {
      const depth = Math.random() * 0.6;
      stars.push({
        x: Math.random() * w * 0.55,
        y: h * 0.6 + Math.random() * h * 0.4,
        r: 0.3 + depth * 1.1,
        a: 0.12 + depth * 0.35,
        speed: 0.01 + depth * 0.045,
        tw: Math.random() * Math.PI * 2,
        warm: Math.random() < 0.18,
      });
    }
  };

  const draw = (now: number) => {
    ctx.clearRect(0, 0, w, h);
    pointerStrength += (pointerTarget - pointerStrength) * 0.16;
    // nebulosas bem fracas: âmbar na órbita, azulada no canto
    const n1 = ctx.createRadialGradient(
      w * 0.74,
      h * 0.5,
      0,
      w * 0.74,
      h * 0.5,
      w * 0.45,
    );
    n1.addColorStop(0, "rgba(255,176,63,0.07)");
    n1.addColorStop(1, "rgba(255,176,63,0)");
    ctx.fillStyle = n1;
    ctx.fillRect(0, 0, w, h);
    const n2 = ctx.createRadialGradient(
      w * 0.18,
      h * 0.82,
      0,
      w * 0.18,
      h * 0.82,
      w * 0.35,
    );
    n2.addColorStop(0, "rgba(120,140,190,0.04)");
    n2.addColorStop(1, "rgba(120,140,190,0)");
    ctx.fillStyle = n2;
    ctx.fillRect(0, 0, w, h);

    for (const s of stars) {
      if (!still) {
        s.x -= s.speed;
        if (s.x < -2) s.x = w + 2;
      }
      const twinkle = still ? 1 : 0.65 + 0.35 * Math.sin(now / 900 + s.tw);
      const proximity = Math.max(0, 1 - Math.hypot(s.x - pointerX, s.y - pointerY) / 140);
      const sparkle = pointerStrength * proximity * proximity;
      if (sparkle > 0.04) {
        ctx.globalAlpha = sparkle * 0.17;
        ctx.fillStyle = "#ffd18a";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r + sparkle * 7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = s.a * twinkle;
      ctx.fillStyle = s.warm ? "#ffd59a" : "#f5f0e7";
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
      if (sparkle > 0.04) {
        ctx.globalAlpha = sparkle * 0.52;
        ctx.fillStyle = "#ffdb9e";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r + sparkle * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (sparkle > 0.25) {
        const ray = 3 + sparkle * 5;
        ctx.globalAlpha = sparkle * 0.24;
        ctx.strokeStyle = "#ffdb9e";
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(s.x - ray, s.y);
        ctx.lineTo(s.x + ray, s.y);
        ctx.moveTo(s.x, s.y - ray);
        ctx.lineTo(s.x, s.y + ray);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // Estrelas cadentes: nascem em qualquer parte do hero, indo para a
    // esquerda ou para a direita, até duas ao mesmo tempo.
    if (!still && shots.length < 2 && now > nextShot) {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const angle = 0.18 + Math.random() * 0.45; // inclinação
      shots.push({
        x: w * (0.05 + Math.random() * 0.9),
        y: h * (0.03 + Math.random() * 0.75),
        vx: Math.cos(angle) * 9 * dir,
        vy: Math.sin(angle) * 9 + 2,
        len: 90 + Math.random() * 60,
        t: 0,
      });
      nextShot = now + 2000 + Math.random() * 2000;
    }
    shots = shots.filter((s) => {
      s.t += 1;
      const x = s.x + s.t * s.vx;
      const y = s.y + s.t * s.vy;
      const k = s.len / Math.hypot(s.vx, s.vy);
      const tx = x - s.vx * k;
      const ty = y - s.vy * k;
      const life = 1 - s.t / 55;
      const g = ctx.createLinearGradient(x, y, tx, ty);
      g.addColorStop(0, `rgba(255,214,150,${0.5 * life})`);
      g.addColorStop(1, "rgba(255,214,150,0)");
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      return s.t <= 55;
    });
  };

  const loop = (now: number) => {
    draw(now);
    frame = paused ? 0 : requestAnimationFrame(loop);
  };

  seed();
  if (still) draw(0);
  else frame = requestAnimationFrame(loop);

  const resize = new ResizeObserver(() => {
    seed();
    if (still || paused) draw(performance.now());
  });
  resize.observe(host);

  return {
    setPointer(x: number, y: number) {
      pointerX = x;
      pointerY = y;
      pointerTarget = 1;
      if (still) {
        pointerStrength = 1;
        draw(performance.now());
      }
    },
    clearPointer() {
      pointerTarget = 0;
      if (still) {
        pointerStrength = 0;
        draw(performance.now());
      }
    },
    pause(value: boolean) {
      if (still || value === paused) return;
      paused = value;
      if (!paused && !frame) frame = requestAnimationFrame(loop);
    },
    stop() {
      cancelAnimationFrame(frame);
      resize.disconnect();
    },
  };
}
