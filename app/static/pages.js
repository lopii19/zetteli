// What the server's pages ask of a script: a user's own colour, which the content security policy refuses as a style
// attribute, and the button that shows a password as typed.
for (const el of document.querySelectorAll('[data-colour]')) el.style.setProperty('--swatch', el.dataset.colour);
for (const button of document.querySelectorAll('[data-reveal]')) {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.reveal);
    input.type = input.type === 'password' ? 'text' : 'password';
    button.setAttribute('aria-pressed', input.type === 'text');
  });
}
