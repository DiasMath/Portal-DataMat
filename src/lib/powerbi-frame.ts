export const DEFAULT_FRAME_COLOR = "#071b3a";
export const DEFAULT_FRAME_WIDTH = 12;

export function resolveFrameColor(value: unknown): string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value
    : DEFAULT_FRAME_COLOR;
}

export function resolveFrameWidth(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 48
    ? value
    : DEFAULT_FRAME_WIDTH;
}
