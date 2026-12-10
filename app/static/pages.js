// What the server's pages ask of a script: a user's own colour, which the content security policy refuses as a style
// attribute, a day written as the page's language writes it, the button that shows a password as typed, and a sheet's
// Cancel.
for (const el of document.querySelectorAll('[data-colour]')) el.style.setProperty('--swatch', el.dataset.colour);
for (const el of document.querySelectorAll('time')) {
  el.textContent = new Date(`${el.dateTime}T12:00:00`).toLocaleDateString(document.documentElement.lang, { weekday: 'short', day: 'numeric', month: 'long' });
}
for (const button of document.querySelectorAll('[data-reveal]')) {
  button.addEventListener('click', () => {
    const input = button.previousElementSibling;
    input.type = input.type === 'password' ? 'text' : 'password';
    button.setAttribute('aria-pressed', input.type === 'text');
  });
}
// A sheet the address opened closes by going back, so that the next step back does not open it again.
for (const a of document.querySelectorAll('.overlay a[href="#"]')) {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    history.back();
  });
}
