import type { CustomColorway } from "../types";

export function hexToRgb(hex: string, fallback: [number, number, number] = [245, 165, 36]): [number, number, number] {
  const cleaned = (hex || "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return [r, g, b];
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  return fallback;
}

export function isDarkHex(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex, [10, 10, 12]);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma < 135;
}

export function applyCustomColorway(colors: CustomColorway): boolean {
  const root = document.documentElement;
  const dark = isDarkHex(colors.bg);
  const [br, bg, bb] = hexToRgb(colors.bg, dark ? [7, 7, 6] : [245, 245, 247]);
  const [pr, pg, pb] = hexToRgb(colors.primary, [245, 165, 36]);
  const [sr, sg, sb] = hexToRgb(colors.secondary, [255, 209, 102]);
  const [tr, tg, tb] = hexToRgb(colors.text, dark ? [246, 243, 238] : [29, 29, 31]);

  if (dark) root.classList.add("dark");
  else root.classList.remove("dark");

  const surfaceLift = dark
    ? `rgba(${Math.min(255, br + 18)}, ${Math.min(255, bg + 18)}, ${Math.min(255, bb + 20)}, 0.78)`
    : `rgba(255, 255, 255, 0.88)`;
  const chromeBg = dark
    ? `rgba(${Math.min(255, br + 10)}, ${Math.min(255, bg + 10)}, ${Math.min(255, bb + 12)}, 0.72)`
    : `rgba(255, 255, 255, 0.78)`;

  root.style.setProperty("--app-bg", `rgb(${br}, ${bg}, ${bb})`);
  root.style.setProperty("--sidebar-bg", chromeBg);
  root.style.setProperty("--surface", surfaceLift);
  root.style.setProperty(
    "--surface-subtle",
    dark ? `rgba(255, 255, 255, 0.045)` : `rgba(0, 0, 0, 0.035)`
  );
  root.style.setProperty(
    "--surface-hover",
    dark ? `rgba(255, 255, 255, 0.085)` : `rgba(0, 0, 0, 0.06)`
  );
  root.style.setProperty(
    "--border",
    dark ? `rgba(255, 255, 255, 0.085)` : `rgba(0, 0, 0, 0.08)`
  );
  root.style.setProperty(
    "--border-strong",
    dark ? `rgba(255, 255, 255, 0.16)` : `rgba(0, 0, 0, 0.14)`
  );
  root.style.setProperty("--text-primary", `rgb(${tr}, ${tg}, ${tb})`);
  root.style.setProperty("--text-secondary", `rgba(${tr}, ${tg}, ${tb}, 0.62)`);
  root.style.setProperty("--text-tertiary", `rgba(${tr}, ${tg}, ${tb}, 0.4)`);
  root.style.setProperty("--accent", `rgb(${pr}, ${pg}, ${pb})`);
  root.style.setProperty("--accent-2", `rgb(${sr}, ${sg}, ${sb})`);
  root.style.setProperty("--accent-rgb", `${pr}, ${pg}, ${pb}`);
  root.style.setProperty("--accent-2-rgb", `${sr}, ${sg}, ${sb}`);
  root.style.setProperty("--accent-soft", `rgba(${pr}, ${pg}, ${pb}, ${dark ? 0.16 : 0.12})`);
  return dark;
}

export function getContrastingTextColor(bgHex: string): string {
  return isDarkHex(bgHex) ? "#ffffff" : "#111113";
}
