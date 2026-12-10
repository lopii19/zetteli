// The theme, the accent and the hand this phone was set to, applied before the page paints so that it doesn't flash. "system"
// follows the phone's own setting, also when that changes while the app is open.
const dark = matchMedia('(prefers-color-scheme: dark)');
// onAccent is black or white, the one with more contrast to a colour, by its relative luminance.
const onAccent = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff';
};
const apply = () => {
  const theme = localStorage.getItem('theme') || 'system';
  document.documentElement.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme;
  // The browser's bars take the colour of the theme the app shows, which may not be the phone's.
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.removeAttribute('media');
    meta.content = document.documentElement.dataset.theme === 'light' ? '#f2f2f7' : '#000000';
  }
  // An accent of the phone's own choosing is a colour, "#rrggbb", not a name: the text on it is black or white,
  // whichever reads better.
  const accent = localStorage.getItem('accent') || 'yellow';
  const own = /^#[0-9a-f]{6}$/i.test(accent);
  document.documentElement.dataset.accent = own ? 'custom' : accent;
  document.documentElement.style.setProperty('--accent', own ? accent : '');
  document.documentElement.style.setProperty('--on-accent', own ? onAccent(accent) : '');
  document.documentElement.dataset.hand = localStorage.getItem('hand') || 'right';
};
apply();
dark.addEventListener('change', apply);
addEventListener('themechange', apply);
