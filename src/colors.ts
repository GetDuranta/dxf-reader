export const DEFAULT_ACI = 7;

const HUE_FIRST = 10;
const HUE_STEP_DEG = 15;
const HUE_SHADES = [255, 165, 127, 76, 38];
const FIRST_COLORS = [
  0x000000, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080,
  0xc0c0c0,
];
const GRAYS = [0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff];

function hsvColor(hue: number, saturation: number, value: number): number {
  const channel = (n: number) => {
    const k = (n + hue / 60) % 6;
    return Math.round(value * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return (channel(5) << 16) | (channel(3) << 8) | channel(1);
}

const HUE_WHEEL = Array.from({ length: 240 }, (_, i) =>
  hsvColor(Math.floor(i / 10) * HUE_STEP_DEG, i % 2 ? 0.5 : 1, HUE_SHADES[(i % 10) >> 1]),
);

export function aciColor(aci: number): number {
  const gray = GRAYS[aci - HUE_FIRST - HUE_WHEEL.length];
  return FIRST_COLORS[aci] ?? HUE_WHEEL[aci - HUE_FIRST] ?? gray ?? FIRST_COLORS[DEFAULT_ACI];
}
