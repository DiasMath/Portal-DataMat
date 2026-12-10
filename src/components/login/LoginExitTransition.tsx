"use client";

import type { CSSProperties } from "react";
import { SYMBOL_BARS } from "./symbolBars";

export type LoginIconOrigin = {
  left: number;
  top: number;
  width: number;
  height: number;
  dx: number;
  dy: number;
  scale: number;
};

type LoginExitTransitionProps = {
  origin: LoginIconOrigin;
  onComplete: () => void;
};

export function LoginExitTransition({ origin, onComplete }: LoginExitTransitionProps) {
  const iconStyle = {
    left: origin.left,
    top: origin.top,
    width: origin.width,
    height: origin.height,
    "--brand-exit-x": `${origin.dx}px`,
    "--brand-exit-y": `${origin.dy}px`,
    "--brand-exit-scale": origin.scale,
  } as CSSProperties;

  return (
    <div className="brand-login-exit" aria-hidden="true">
      <svg
        className="brand-login-exit-symbol"
        viewBox="0 0 837 1076"
        focusable="false"
        style={iconStyle}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) onComplete();
        }}
      >
        {SYMBOL_BARS.map((path, index) => (
          <path key={index} d={path} fill="#ffb03f" />
        ))}
      </svg>
    </div>
  );
}
