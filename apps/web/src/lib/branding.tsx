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
