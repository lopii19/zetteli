// The theme, the accent and the hand this phone was set to, applied before the page paints so that it doesn't flash. "system"
// follows the phone's own setting, also when that changes while the app is open.
const dark = matchMedia('(prefers-color-scheme: dark)');
// luminance is a colour's relative luminance, and contrast the ratio between two colours, both as WCAG defines them.
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
// clear is a colour mixed with white or black, to, as far as it takes to stand out from a background by a ratio.
const clear = (rgb, from, ratio, to) => {
  for (let part = 0; part < 1; part += 0.05) {
    const mixed = rgb.map((v) => Math.round(v + (to - v) * part));
    if (contrast(mixed, from) >= ratio) return mixed;
  }
  return [to, to, to];
};
const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const apply = () => {
  const theme = localStorage.getItem('theme') || 'system';
  document.documentElement.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme;
  // The browser's bars take the colour of the theme the app shows, which may not be the phone's.
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.removeAttribute('media');
    meta.content = document.documentElement.dataset.theme === 'light' ? '#f2f2f7' : '#000000';
  }
  // An accent of the phone's own choosing is a colour, "#rrggbb", not a name. It may be any colour, and has to show
  // on both themes: it fills as far from the card as the app's own accents are at least, its ink reads on the raised
  // grey as text has to, and the text on it is black or white, whichever reads better.
  const accent = localStorage.getItem('accent') || 'yellow';
  const own = /^#[0-9a-f]{6}$/i.test(accent) && [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16));
  const light = document.documentElement.dataset.theme === 'light';
  const fill = own && (light ? clear(own, [255, 255, 255], 1.5, 0) : clear(own, [28, 28, 30], 3, 255));
  const ink = own && (light ? clear(own, [229, 229, 234], 4.5, 0) : clear(own, [44, 44, 46], 4.5, 255));
  document.documentElement.dataset.accent = own ? 'custom' : accent;
  document.documentElement.style.setProperty('--accent', own ? hex(fill) : '');
  document.documentElement.style.setProperty('--accent-ink', own ? hex(ink) : '');
  document.documentElement.style.setProperty('--on-accent', own ? (luminance(fill) > 0.179 ? '#000' : '#fff') : '');
  document.documentElement.dataset.hand = localStorage.getItem('hand') || 'right';
};
apply();
dark.addEventListener('change', apply);
addEventListener('themechange', apply);
