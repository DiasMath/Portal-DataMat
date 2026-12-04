"use client";

import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef, type CSSProperties } from "react";
import { startSky } from "./loginSky";
import { SYMBOL_BARS } from "./symbolBars";

// Configuração e semente usadas pela hero de DataMat-Site/src/pages/HomeHero.tsx.
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = seeded(17);
const rings = [
  { key: "one", planets: 2, secs: 26, size: 8, opacity: 1 },
  { key: "two", planets: 2, secs: 42, size: 8, opacity: 0.7 },
  { key: "three", planets: 3, secs: 64, size: 6, opacity: 0.5 },
].map((ring, ringIndex) => {
  const duration = ring.secs * (0.85 + random() * 0.3);
  const phase = random();
  return {
    ...ring,
    carriers: Array.from({ length: ring.planets }, (_, index) => ({
      duration,
      delay: -duration * (phase + index / ring.planets + (random() - 0.5) * 0.08),
      reverse: ringIndex % 2 === 1,
    })),
  };
});

const heroPairs = [
  { problem: "Dados dispersos", solution: "Decisões mais claras" },
  { problem: "Rotinas manuais", solution: "Processos no automático" },
  { problem: "Marca sem padrão", solution: "Marca lembrada" },
  { problem: "Site sem contatos", solution: "Site que traz clientes" },
];

const cardPlan = [
  ["outer", -90, 6],
  ["middle", -47, 4],
  ["inner", 180, 3],
  ["outer", 53, 5],
] as const;

export function LoginHero() {
  const sectionRef = useRef<HTMLElement>(null);
  const skyRef = useRef<HTMLCanvasElement>(null);
  const coreRef = useRef<HTMLDivElement>(null);
  const statusIconRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    const canvas = skyRef.current;
    const core = coreRef.current;
    const statusIcon = statusIconRef.current;
    const status = statusRef.current;
    if (!section || !canvas || !core || !statusIcon || !status) return;

    // O mesmo céu do site, com menos estrelas para o painel menor do login.
    const sky = startSky(canvas, false, 0.55);
    const controller = new AbortController();
    const active = new Set<Animation>();
    const pairs = Array.from(section.querySelectorAll<HTMLElement>(".brand-login-card-pair"));
    let visible = true;

    const pause = () => {
      const shouldPause = document.hidden || !visible;
      section.classList.toggle("is-paused", shouldPause);
      sky.pause(shouldPause);
      active.forEach((animation) => shouldPause ? animation.pause() : animation.play());
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      pause();
    });
    observer.observe(section);
    document.addEventListener("visibilitychange", pause);

    const animate = async (element: Element, frames: Keyframe[], options: KeyframeAnimationOptions) => {
      if (controller.signal.aborted) return;
      const animation = element.animate(frames, options);
      active.add(animation);
      if (document.hidden || !visible) animation.pause();
      const cancel = () => animation.cancel();
      controller.signal.addEventListener("abort", cancel, { once: true });
      try {
        await animation.finished;
      } catch {
        // Cancelamento ao sair da página.
      } finally {
        controller.signal.removeEventListener("abort", cancel);
        active.delete(animation);
      }
      return animation;
    };

    const sleep = (ms: number) => new Promise<void>((resolve) => {
      if (controller.signal.aborted) return resolve();
      const cancel = () => {
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        controller.signal.removeEventListener("abort", cancel);
        resolve();
      }, ms);
      controller.signal.addEventListener("abort", cancel, { once: true });
    });

    const typeStatus = async (message: string) => {
      statusIcon.textContent = message[0];
      status.textContent = "";
      for (const character of message.slice(1).trimStart()) {
        if (controller.signal.aborted) return;
        status.textContent += character;
        await sleep(36);
      }
    };

    const pulse = () => {
      const animation = core.animate(
        [{ scale: 1 }, { scale: 1.15, offset: .25 }, { scale: 1 }],
        { duration: 1050, easing: "ease-out" },
      );
      active.add(animation);
      animation.finished.finally(() => active.delete(animation)).catch(() => {});
    };

    // Como no site: as três barras esvaziam juntas e se preenchem em sequência.
    const loadLogo = async () => {
      const levels = Array.from(core.querySelectorAll(".brand-login-level"));
      const shrink = animate(
        core,
        [{ scale: 1 }, { scale: 1.06 }, { scale: 1 }],
        { duration: 650, easing: "ease-in-out" },
      );
      const drained = await Promise.all(levels.map((level) => animate(
        level,
        [{ transform: "translateY(0)" }, { transform: "translateY(1100px)" }],
        { duration: 280, easing: "ease-in", fill: "forwards" },
      )));
      if (controller.signal.aborted) return;
      const filled = await Promise.all(levels.map((level, index) => animate(
        level,
        [{ transform: "translateY(1100px)" }, { transform: "translateY(0)" }],
        { duration: 420, delay: index * 300, easing: "ease-in-out", fill: "both" },
      )));
      filled.forEach((animation) => animation?.cancel());
      drained.forEach((animation) => animation?.cancel());
      await shrink;
    };

    // Entrada: anéis surgem em sequência e as barras da marca se preenchem.
    section.querySelectorAll(".brand-login-orbit").forEach((orbit, index) => {
      void animate(
        orbit,
        [{ opacity: 0, scale: .55 }, { opacity: 1, scale: 1 }],
        { duration: 1600, delay: index * 140, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" },
      );
    });
    void animate(
      core,
      [{ opacity: 0, scale: .8 }, { opacity: 1, scale: 1 }],
      { duration: 800, delay: 200, easing: "ease-out", fill: "backwards" },
    );
    core.querySelectorAll(".brand-login-level").forEach((level, index) => {
      void animate(
        level,
        [{ transform: "translateY(1100px)" }, { transform: "translateY(0)" }],
        { duration: 500, delay: 500 + index * 250, easing: "ease-in-out", fill: "backwards" },
      );
    });

    const run = async () => {
      await sleep(1600);
      while (!controller.signal.aborted) {
        for (let index = 0; index < heroPairs.length; index++) {
          if (controller.signal.aborted) return;
          const pair = pairs[index];
          const item = heroPairs[index];
          if (!pair) continue;
          await typeStatus(`› processando: ${item.problem.toLowerCase()}…`);
          await sleep(350);
          if (controller.signal.aborted) return;

          const from = pair.getBoundingClientRect();
          const to = core.getBoundingClientRect();
          const dx = to.left + to.width / 2 - (from.left + from.width / 2);
          const dy = to.top + to.height / 2 - (from.top + from.height / 2);
          const destination = `translate(${dx}px, ${dy}px) scale(.2)`;
          const outbound = await animate(
            pair,
            [{ transform: "translate(0, 0) scale(1)", opacity: 1 }, { transform: destination, opacity: 0 }],
            { duration: 800, easing: "ease-in", fill: "forwards" },
          );
          if (controller.signal.aborted) return;
          await loadLogo();
          if (controller.signal.aborted) return;
          pair.classList.add("is-solution");
          outbound?.cancel();

          pulse();
          const inbound = await animate(
            pair,
            [{ transform: destination, opacity: 0 }, { transform: "translate(0, 0) scale(1)", opacity: 1 }],
            { duration: 800, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" },
          );
          inbound?.cancel();
          await typeStatus(`✓ resolvido: ${item.solution.toLowerCase()}!`);
          await sleep(700);
        }
        await sleep(1200);
        const exits = await Promise.all(pairs.map((pair, index) => animate(
          pair,
          [{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(28px)", opacity: 0 }],
          { duration: 420, delay: index * 80, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" },
        )));
        if (controller.signal.aborted) return;
        pairs.forEach((pair) => pair.classList.remove("is-solution"));
        const entrances = pairs.map((pair, index) => animate(
          pair,
          [{ transform: "translateY(-28px)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }],
          { duration: 540, delay: index * 90, easing: "cubic-bezier(.16,1,.3,1)", fill: "both" },
        ));
        exits.forEach((animation) => animation?.cancel());
        const entered = await Promise.all(entrances);
        entered.forEach((animation) => animation?.cancel());
        statusIcon.textContent = "";
        status.textContent = "aguardando…";
        await sleep(1000);
      }
    };
    void run();

    return () => {
      controller.abort();
      observer.disconnect();
      document.removeEventListener("visibilitychange", pause);
      active.forEach((animation) => animation.cancel());
      sky.stop();
    };
  }, []);

  return (
    <section ref={sectionRef} className="brand-login-story" aria-label="Identidade DATAMAT">
      <canvas ref={skyRef} className="brand-login-sky" aria-hidden="true" />
      <div className="brand-login-story-art" aria-hidden="true">
        <span className="brand-login-story-glow" />
        {rings.map((ring) => (
          <div key={ring.key} className={`brand-login-orbit brand-login-orbit-${ring.key}`}>
            {ring.carriers.map((carrier, index) => (
              <span
                key={index}
                className="brand-login-orbit-carrier"
                style={{
                  animationDuration: `${carrier.duration.toFixed(2)}s`,
                  animationDelay: `${carrier.delay.toFixed(2)}s`,
                  animationDirection: carrier.reverse ? "reverse" : "normal",
                }}
              >
                <span
                  className="brand-login-orbit-planet"
                  style={{ width: ring.size, height: ring.size, opacity: ring.opacity }}
                />
              </span>
            ))}
          </div>
        ))}
        <div ref={coreRef} className="brand-login-core">
          <svg viewBox="0 0 837 1076" aria-hidden="true">
            <defs>
              {SYMBOL_BARS.map((_, index) => (
                <clipPath key={index} id={`login-bar-${index}`}>
                  <rect className="brand-login-level" x="-10" y="0" width="860" height="1100" />
                </clipPath>
              ))}
            </defs>
            {SYMBOL_BARS.map((path, index) => (
              <path key={`track-${index}`} className="brand-login-core-track" d={path} />
            ))}
            {SYMBOL_BARS.map((path, index) => (
              <path
                key={`fill-${index}`}
                className="brand-login-core-fill"
                d={path}
                clipPath={`url(#login-bar-${index})`}
              />
            ))}
          </svg>
        </div>
        {heroPairs.map((pair, index) => {
          const [lane, degrees, sweep] = cardPlan[index];
          const motion = {
            "--card-arc-from": `${degrees - sweep}deg`,
            "--card-arc-to": `${degrees + sweep}deg`,
            "--card-counter-from": `${-degrees + sweep}deg`,
            "--card-counter-to": `${-degrees - sweep}deg`,
            "--card-motion-delay": `${-index * 11}s`,
          } as CSSProperties;
          return (
            <div key={pair.problem} className={`brand-login-card-lane is-${lane}`} style={motion}>
              <div className="brand-login-card-arm">
                <div className="brand-login-card-mount">
                  <div className="brand-login-card-upright">
                    <div className="brand-login-card-bob">
                      <div className="brand-login-card-pair">
                        <span className="brand-login-card-problem">{pair.problem}</span>
                        <span className="brand-login-card-solution">
                          {pair.solution} <ArrowUpRight size={14} />
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="brand-login-story-caption">
        <p>Do dado à decisão.</p>
        <span className="brand-login-live" aria-hidden="true">
          <span ref={statusIconRef} className="brand-login-live-icon" />
          <span ref={statusRef}>aguardando…</span>
          <span className="brand-login-live-caret" />
        </span>
      </div>
    </section>
  );
}
