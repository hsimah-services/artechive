// Runs in a sandboxed frame. console.log shows up in the console below.
// Note: eval() and new Function() are blocked here by the page's security policy.
const button = document.querySelector('#counter');
const label = button.querySelector('span');
let clicks = 0;

button.addEventListener('click', () => {
  clicks += 1;
  label.textContent = clicks;
  console.log('click', clicks);
  if (clicks % 5 === 0) console.warn(clicks + ' clicks! Take a break?');
});

console.log('Ready. Click the button.');
