import { Game } from './game/game.js';

function webglOK() {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch { return false; }
}

const canvas = document.getElementById('view');
const ui = document.getElementById('ui');
if (!webglOK()) {
  const s = document.getElementById('splash');
  s.classList.add('active');
  s.querySelector('.hint').textContent = 'This browser does not support WebGL2. Use a recent Chrome, Edge, Firefox or Safari.';
} else {
  const game = new Game(canvas, ui);
  // Expose for debugging and automated browser tests only.
  if (import.meta.env?.DEV || new URLSearchParams(location.search).has('debug')) window.__game = game;
}
