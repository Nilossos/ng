import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));

const palettes = {
  yanvar: ['#24323a', '#6d8490', '#c5d2d8'],
  fevral: ['#243040', '#6a7d96', '#c8d2e0'],
  mart: ['#24322c', '#6a8476', '#c9d6ce'],
};

const scenes = [
  ['yanvar-elka-1', 'tree'],
  ['yanvar-elka-2', 'lights'],
  ['yanvar-elka-3', 'orb'],
  ['yanvar-elka-4', 'lights'],
  ['yanvar-katok-1', 'rink'],
  ['yanvar-katok-2', 'rink'],
  ['yanvar-katok-3', 'rink'],
  ['yanvar-katok-4', 'rink'],
  ['yanvar-stol-1', 'table'],
  ['yanvar-stol-2', 'candles'],
  ['yanvar-stol-3', 'fruit'],
  ['yanvar-stol-4', 'table'],
  ['yanvar-dvor-1', 'yard'],
  ['fevral-sneg-1', 'snow'],
  ['fevral-sneg-2', 'snow'],
  ['fevral-sneg-3', 'snow'],
  ['fevral-sneg-4', 'snow'],
  ['fevral-okno-1', 'window'],
  ['fevral-okno-2', 'window'],
  ['fevral-okno-3', 'window'],
  ['fevral-okno-4', 'tea'],
  ['fevral-alley-1', 'alley'],
  ['fevral-alley-2', 'alley'],
  ['fevral-alley-3', 'window'],
  ['mart-kapel-1', 'thaw'],
  ['mart-kapel-2', 'thaw'],
  ['mart-kapel-3', 'thaw'],
  ['mart-kapel-4', 'thaw'],
  ['mart-park-1', 'park'],
  ['mart-park-2', 'park'],
  ['mart-park-3', 'park'],
  ['mart-park-4', 'park'],
  ['mart-light-1', 'dusk'],
  ['mart-light-2', 'park'],
  ['mart-light-3', 'thaw'],
];

function motif(kind, a, b) {
  if (kind === 'tree') {
    return `<polygon points="400,120 250,430 550,430" fill="${b}" opacity=".8"/>
      <polygon points="400,190 280,450 520,450" fill="${a}" opacity=".7"/>
      <rect x="382" y="450" width="36" height="50" fill="${a}"/>`;
  }
  if (kind === 'lights') {
    return `<circle cx="220" cy="180" r="18" fill="${b}"/><circle cx="340" cy="140" r="14" fill="${a}"/>
      <circle cx="470" cy="190" r="16" fill="${b}"/><circle cx="590" cy="150" r="12" fill="${a}"/>
      <path d="M180 210 C300 120, 500 120, 640 220" fill="none" stroke="#fff" stroke-width="6" opacity=".45"/>`;
  }
  if (kind === 'orb') {
    return `<circle cx="400" cy="280" r="110" fill="${b}"/><circle cx="360" cy="240" r="28" fill="#fff" opacity=".45"/>`;
  }
  if (kind === 'rink') {
    return `<ellipse cx="400" cy="360" rx="260" ry="90" fill="${a}" opacity=".7"/>
      <ellipse cx="400" cy="360" rx="180" ry="54" fill="none" stroke="#fff" stroke-width="8" opacity=".5"/>`;
  }
  if (kind === 'table' || kind === 'fruit') {
    return `<ellipse cx="400" cy="390" rx="240" ry="70" fill="${a}"/>
      <circle cx="300" cy="340" r="28" fill="${b}"/><circle cx="360" cy="328" r="24" fill="#fff" opacity=".5"/>
      <circle cx="470" cy="336" r="30" fill="${b}"/>`;
  }
  if (kind === 'candles') {
    return `<rect x="300" y="250" width="28" height="120" rx="8" fill="${a}"/>
      <rect x="390" y="220" width="28" height="150" rx="8" fill="${b}"/>
      <rect x="480" y="260" width="28" height="110" rx="8" fill="${a}"/>
      <circle cx="314" cy="236" r="12" fill="${b}"/><circle cx="404" cy="206" r="12" fill="${b}"/><circle cx="494" cy="246" r="12" fill="${b}"/>`;
  }
  if (kind === 'yard') {
    return `<rect x="140" y="250" width="180" height="160" fill="${a}" opacity=".75"/>
      <polygon points="140,250 230,170 320,250" fill="${b}"/>
      <rect x="470" y="210" width="200" height="200" fill="${b}" opacity=".7"/>
      <circle cx="620" cy="140" r="46" fill="${b}"/>`;
  }
  if (kind === 'snow') {
    return `<circle cx="180" cy="140" r="8" fill="#fff"/><circle cx="280" cy="200" r="6" fill="#fff"/>
      <circle cx="420" cy="120" r="9" fill="#fff"/><circle cx="560" cy="180" r="7" fill="#fff"/>
      <path d="M0 430 C160 360, 320 470, 480 400 S760 360, 800 430 L800 600 L0 600 Z" fill="${a}" opacity=".55"/>`;
  }
  if (kind === 'window' || kind === 'tea') {
    return `<rect x="230" y="140" width="340" height="280" rx="18" fill="${a}" opacity=".35" stroke="#fff" stroke-width="10"/>
      <path d="M400 140 V420 M230 280 H570" stroke="#fff" stroke-width="8" opacity=".7"/>
      <circle cx="500" cy="360" r="28" fill="${b}"/>`;
  }
  if (kind === 'alley') {
    return `<path d="M250 520 L360 180 L440 180 L560 520 Z" fill="${a}" opacity=".45"/>
      <circle cx="300" cy="220" r="50" fill="${b}" opacity=".7"/><circle cx="520" cy="200" r="60" fill="${b}" opacity=".55"/>`;
  }
  if (kind === 'thaw') {
    return `<path d="M180 160 C180 260, 220 280, 220 360" fill="none" stroke="${a}" stroke-width="10"/>
      <ellipse cx="400" cy="430" rx="180" ry="40" fill="${b}" opacity=".55"/>
      <circle cx="220" cy="372" r="10" fill="${a}"/>`;
  }
  if (kind === 'park') {
    return `<circle cx="250" cy="250" r="70" fill="${b}" opacity=".75"/><circle cx="520" cy="230" r="90" fill="${a}" opacity=".6"/>
      <rect x="300" y="390" width="200" height="18" rx="8" fill="${a}"/>`;
  }
  return `<circle cx="620" cy="150" r="70" fill="${b}"/><path d="M0 420 C200 340, 420 480, 800 380 L800 600 L0 600 Z" fill="${a}" opacity=".5"/>`;
}

function svg([id, kind]) {
  const month = id.split('-')[0];
  const [bg, a, b] = palettes[month];
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600" role="img">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${bg}"/>
      <stop offset="1" stop-color="${a}"/>
    </linearGradient>
  </defs>
  <rect width="800" height="600" fill="url(#g)"/>
  <circle cx="650" cy="110" r="80" fill="${b}" opacity=".55"/>
  <circle cx="140" cy="470" r="120" fill="${a}" opacity=".28"/>
  ${motif(kind, a, b)}
</svg>
`;
}

for (const scene of scenes) {
  writeFileSync(join(dir, `${scene[0]}.svg`), svg(scene));
}
console.log(`wrote ${scenes.length} svg files`);
