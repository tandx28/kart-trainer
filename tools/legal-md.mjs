// Writes TERMS.md and PRIVACY.md from src/ui/legal.js so the repository copies match the game.
import { writeFileSync } from 'node:fs';
import { LEGAL_SECTIONS, LEGAL_VERSION, LEGAL_UPDATED } from '../src/ui/legal.js';
const head = (t) => `# ${t}\n\nVersion ${LEGAL_VERSION} · last updated ${LEGAL_UPDATED}. This is the same text the game shows on first launch and under Legal & Privacy.\n\n`;
const sec = (s) => `## ${s.title}\n\n${s.body.map((p) => p + '\n').join('\n')}\n`;
writeFileSync('TERMS.md', head('Kart Trainer: Disclaimer and Terms of Use') + sec(LEGAL_SECTIONS[0]) + sec(LEGAL_SECTIONS[1]));
writeFileSync('PRIVACY.md', head('Kart Trainer: Privacy Notice') + sec(LEGAL_SECTIONS[2]));
console.log('wrote TERMS.md, PRIVACY.md');
