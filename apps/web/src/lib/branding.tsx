import { useEffect } from 'react';
import { useBranding } from '../api/hooks';

let name = 'AFT';

/** The product name from Settings → Branding, for page titles. */
export const appName = () => name;

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (rgb: number[]) =>
  `#${rgb
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** WCAG relative luminance of an sRGB colour (0–255 channels). */
const relLum = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

/** The colour darkened until white text on it reaches 4.6:1 (WCAG AA for normal text). */
export function strongShade(rgb: number[]): number[] {
  let k = 1;
  let c = rgb;
  while (k > 0.2 && 1.05 / (relLum(c) + 0.05) < 4.6) {
    k -= 0.02;
    c = rgb.map((v) => v * k);
  }
  return c;
}

/** Applies Settings → Branding to the page: name, primary colour, favicon. Renders nothing. */
export function BrandingEffect() {
  const b = useBranding().data;
  useEffect(() => {
    if (!b) return;
    const prev = name;
    name = b.app_name || 'AFT';
    if (prev !== name) document.title = document.title.replace(new RegExp(`${prev}$`), name);
    const root = document.documentElement.style;
    if (/^#[0-9a-f]{6}$/i.test(b.primary_color)) {
      const rgb = hex(b.primary_color);
      // Relative luminance decides dark or light text on primary buttons.
      const lum = (0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!) / 255;
      root.setProperty('--primary', b.primary_color);
      root.setProperty('--primary-hover', toHex(rgb.map((v) => v * 0.88)));
      root.setProperty('--primary-text', lum > 0.55 ? '#0f1a10' : '#ffffff');
      const strong = strongShade(rgb);
      root.setProperty('--primary-strong', toHex(strong));
      root.setProperty('--primary-strong-hover', toHex(strong.map((v) => v * 0.86)));
    }
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    if (b.favicon) {
      link.removeAttribute('type');
      link.href = b.favicon;
    } else {
      link.type = 'image/svg+xml';
      link.href = '/admin/favicon.svg';
    }
  }, [b]);
  return null;
}
