"use client";

import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef } from "react";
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

// A defasagem mantém os cartões em quadrantes distintos, mesmo em anéis diferentes.
const cardPlan = [
  { lane: "inner", degrees: -90 },
  { lane: "middle", degrees: 0 },
  { lane: "inner", degrees: 90 },
  { lane: "middle", degrees: 180 },
] as const;
const cardOrbitDuration = 300_000;

export function LoginHero() {
  const sectionRef = useRef<HTMLElement>(null);
  const skyRef = useRef<HTMLCanvasElement>(null);
  const coreRef = useRef<HTMLDivElement>(null);
  const statusIconRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    const art = section?.querySelector<HTMLElement>(".brand-login-story-art");
    const caption = section?.querySelector<HTMLElement>(".brand-login-story-caption");
    if (!section || !art || !caption) return;

    const cards = Array.from(section.querySelectorAll<HTMLElement>(".brand-login-card-lane"))
      .flatMap((lane, index) => {
        const arm = lane.querySelector<HTMLElement>(".brand-login-card-arm");
        const upright = lane.querySelector<HTMLElement>(".brand-login-card-upright");
        const pair = lane.querySelector<HTMLElement>(".brand-login-card-pair");
        return arm && upright && pair && cardPlan[index]
          ? [{ lane, arm, upright, pair, degrees: cardPlan[index].degrees }]
          : [];
      });
    let centerX = 0;
    let centerY = 0;
    let storyWidth = 0;
    let storyHeight = 0;
    let captionLeft = 0;
    let captionRight = 0;
    let captionTop = 0;
    let cardSizes = cards.map(() => ({ radius: 0, width: 0, height: 0 }));
    let elapsed = 0;
    let previousTime = 0;
    let previousPaint = 0;
    let frameId = 0;
    let visible = true;

    const measure = () => {
      const story = section.getBoundingClientRect();
      const artwork = art.getBoundingClientRect();
      const captionBounds = caption.getBoundingClientRect();
      storyWidth = story.width;
      storyHeight = story.height;
      centerX = artwork.left - story.left + artwork.width / 2;
      centerY = artwork.top - story.top + artwork.height / 2;
      captionLeft = captionBounds.left - story.left;
      captionRight = captionBounds.right - story.left;
      captionTop = captionBounds.top - story.top;
      cardSizes = cards.map(({ lane, pair }) => ({
        radius: lane.offsetWidth / 2,
        width: pair.offsetWidth,
        height: pair.offsetHeight,
      }));
    };

    const clamp = (value: number, low: number, high: number) =>
      Math.max(low, Math.min(high, value));

    const paint = () => {
      if (!storyWidth || !storyHeight) return;
      cards.forEach(({ arm, upright, pair, degrees }, index) => {
        const { radius, width, height } = cardSizes[index];
        if (!width || !height) return;
        const angle = degrees + elapsed / cardOrbitDuration * 360;
        const radians = angle * Math.PI / 180;
        const anchorX = centerX + radius * Math.cos(radians);
        const anchorY = centerY + radius * Math.sin(radians);
        const x = clamp(anchorX, width / 2 + 12, storyWidth - width / 2 - 12);
        const crossesCaption = x - width / 2 < captionRight + 12 &&
          x + width / 2 > captionLeft - 12;
        const bottomLimit = crossesCaption ? captionTop - 12 : storyHeight - 12;
        const y = clamp(anchorY, height / 2 + 12, bottomLimit - height / 2);
        arm.style.rotate = `${angle}deg`;
        upright.style.rotate = `${-angle}deg`;
        pair.style.translate = `calc(-50% + ${x - anchorX}px) calc(-50% + ${y - anchorY}px)`;
      });
    };

    const tick = (now: number) => {
      frameId = 0;
      if (previousTime) elapsed = (elapsed + Math.min(now - previousTime, 100)) % cardOrbitDuration;
      previousTime = now;
      if (now - previousPaint >= 32) {
        paint();
        previousPaint = now;
      }
      frameId = requestAnimationFrame(tick);
    };

    const sync = () => {
      const shouldRun = visible && !document.hidden && storyWidth > 0;
      if (shouldRun && !frameId) {
        previousTime = 0;
        frameId = requestAnimationFrame(tick);
      } else if (!shouldRun && frameId) {
        cancelAnimationFrame(frameId);
        frameId = 0;
        previousTime = 0;
      }
    };

    const resize = new ResizeObserver(() => { measure(); paint(); sync(); });
    resize.observe(section);
    resize.observe(art);
    resize.observe(caption);
    cards.forEach(({ pair }) => resize.observe(pair));
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    intersection.observe(section);
    document.addEventListener("visibilitychange", sync);
    measure();
    paint();
    sync();

    return () => {
      if (frameId) cancelAnimationFrame(frameId);
      resize.disconnect();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  useEffect(() => {
    const section = sectionRef.current;
    const canvas = skyRef.current;
    const core = coreRef.current;
    const statusIcon = statusIconRef.current;
    const status = statusRef.current;
    const login = section?.closest<HTMLElement>(".brand-login");
    if (!section || !login || !canvas || !core || !statusIcon || !status) return;

    const cursorPreview = new URLSearchParams(window.location.search).get("cursor") || "arrow";
    if (["cross", "diamond", "spark", "arrow", "arrow-blend"].includes(cursorPreview)) {
      login.dataset.cursor = cursorPreview;
    }

    // O mesmo céu do site, com menos estrelas para o painel menor do login.
    const sky = startSky(canvas, false, 0.55);
    const controller = new AbortController();
    const active = new Set<Animation>();
    const pairs = Array.from(section.querySelectorAll<HTMLElement>(".brand-login-card-pair"));
    let visible = true;
    let pointerFrame = 0;
    let pointerX = 0;
    let pointerY = 0;
    let previousPointerX: number | null = null;
    let previousPointerY: number | null = null;
    let cursorAngle = 0;
    let panelTarget: HTMLElement | null = null;
    let highlightedPair: HTMLElement | null = null;
    let tiltedPair: HTMLElement | null = null;

    const clearStoryPointer = () => {
      section.classList.remove("is-pointer-active", "is-core-near");
      highlightedPair?.classList.remove("is-cursor-near");
      tiltedPair?.classList.remove("is-tilted");
      highlightedPair = null;
      tiltedPair = null;
      sky.clearPointer();
    };

    const updatePointer = () => {
      pointerFrame = 0;
      let displayX = pointerX;
      let displayY = pointerY;
      if (panelTarget) {
        const rect = panelTarget.getBoundingClientRect();
        const dx = rect.left + rect.width / 2 - pointerX;
        const dy = rect.top + rect.height / 2 - pointerY;
        const distance = Math.hypot(dx, dy);
        if (distance < 100) {
          displayX += Math.max(-9, Math.min(9, dx * .14));
          displayY += Math.max(-9, Math.min(9, dy * .14));
        }
      }
      login.style.setProperty("--cursor-x", `${Math.round(displayX)}px`);
      login.style.setProperty("--cursor-y", `${Math.round(displayY)}px`);
      const bounds = section.getBoundingClientRect();
      if (pointerX < bounds.left || pointerX >= bounds.right || pointerY < bounds.top || pointerY >= bounds.bottom) {
        clearStoryPointer();
        return;
      }
      section.classList.add("is-pointer-active");
      const localX = pointerX - bounds.left;
      const localY = pointerY - bounds.top;

      let nearest: HTMLElement | null = null;
      let distance = 48;
      for (const pair of pairs) {
        const rect = pair.getBoundingClientRect();
        const dx = Math.max(rect.left - pointerX, 0, pointerX - rect.right);
        const dy = Math.max(rect.top - pointerY, 0, pointerY - rect.bottom);
        const candidate = Math.hypot(dx, dy);
        if (candidate < distance) {
          nearest = pair;
          distance = candidate;
        }
      }
      if (highlightedPair !== nearest) {
        highlightedPair?.classList.remove("is-cursor-near");
        nearest?.classList.add("is-cursor-near");
        highlightedPair = nearest;
      }

      const nearestRect = nearest?.getBoundingClientRect();
      const nextTilt = nearest && nearestRect &&
        pointerX >= nearestRect.left && pointerX <= nearestRect.right &&
        pointerY >= nearestRect.top && pointerY <= nearestRect.bottom
        ? nearest : null;
      if (tiltedPair !== nextTilt) {
        tiltedPair?.classList.remove("is-tilted");
        nextTilt?.classList.add("is-tilted");
        tiltedPair = nextTilt;
      }
      if (nextTilt && nearestRect) {
        const x = (pointerX - nearestRect.left) / nearestRect.width * 2 - 1;
        const y = (pointerY - nearestRect.top) / nearestRect.height * 2 - 1;
        nextTilt.style.setProperty("--card-tilt-x", `${(-y * 12).toFixed(2)}deg`);
        nextTilt.style.setProperty("--card-tilt-y", `${(x * 12).toFixed(2)}deg`);
      }

      const coreBounds = core.getBoundingClientRect();
      const coreDistance = Math.hypot(
        pointerX - coreBounds.left - coreBounds.width / 2,
        pointerY - coreBounds.top - coreBounds.height / 2,
      );
      section.classList.toggle("is-core-near", coreDistance < coreBounds.width * .85);
      section.style.setProperty("--cursor-x", `${Math.round(localX)}px`);
      section.style.setProperty("--cursor-y", `${Math.round(localY)}px`);
      sky.setPointer(localX, localY);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const isPanelPointer = event.target instanceof Element && Boolean(event.target.closest(".brand-login-panel"));
      login.classList.toggle("is-panel-pointer", isPanelPointer);
      panelTarget = isPanelPointer && event.target instanceof Element
        ? event.target.closest<HTMLElement>("button, a, input, textarea, select, [role='button']")
        : null;
      if (previousPointerX !== null && previousPointerY !== null) {
        const dx = event.clientX - previousPointerX;
        const dy = event.clientY - previousPointerY;
        if (Math.hypot(dx, dy) > 2) {
          const targetAngle = Math.atan2(dy, dx) * 180 / Math.PI;
          cursorAngle += ((targetAngle - cursorAngle + 540) % 360) - 180;
          login.style.setProperty("--cursor-angle", `${cursorAngle}deg`);
        }
      }
      previousPointerX = event.clientX;
      previousPointerY = event.clientY;
      pointerX = event.clientX;
      pointerY = event.clientY;
      login.classList.add("is-pointer-active");
      if (!pointerFrame) pointerFrame = requestAnimationFrame(updatePointer);
    };

    const handlePointerDown = (event: PointerEvent) => {
      handlePointerMove(event);
      if (!login.dataset.cursor?.startsWith("arrow") || event.pointerType === "touch") return;
      const ripple = document.createElement("span");
      ripple.className = "brand-login-click-ripple";
      ripple.style.left = `${event.clientX}px`;
      ripple.style.top = `${event.clientY}px`;
      ripple.addEventListener("animationend", () => ripple.remove(), { once: true });
      login.appendChild(ripple);
    };

    const handlePointerLeave = () => {
      if (pointerFrame) cancelAnimationFrame(pointerFrame);
      pointerFrame = 0;
      login.classList.remove("is-pointer-active", "is-panel-pointer");
      panelTarget = null;
      clearStoryPointer();
    };

    login.addEventListener("pointermove", handlePointerMove);
    login.addEventListener("pointerdown", handlePointerDown);
    login.addEventListener("pointerleave", handlePointerLeave);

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
      handlePointerLeave();
      login.removeEventListener("pointermove", handlePointerMove);
      login.removeEventListener("pointerdown", handlePointerDown);
      login.removeEventListener("pointerleave", handlePointerLeave);
      login.querySelectorAll(".brand-login-click-ripple").forEach((ripple) => ripple.remove());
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
          const { lane, degrees } = cardPlan[index];
          return (
            <div key={pair.problem} className={`brand-login-card-lane is-${lane}`}>
              <div className="brand-login-card-arm" style={{ rotate: `${degrees}deg` }}>
                <div className="brand-login-card-mount">
                  <div className="brand-login-card-upright" style={{ rotate: `${-degrees}deg` }}>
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
