// The theme and the accent this phone was set to, applied before the page paints so that it doesn't flash. "system"
// follows the phone's own setting, also when that changes while the app is open.
const dark = matchMedia('(prefers-color-scheme: dark)');
const apply = () => {
  const theme = localStorage.getItem('theme') || 'system';
  document.documentElement.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.accent = localStorage.getItem('accent') || 'yellow';
};
apply();
dark.addEventListener('change', apply);
addEventListener('themechange', apply);
