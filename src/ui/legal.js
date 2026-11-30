// Disclaimer, terms of use and privacy notice shown on first launch and from the main menu
// (Legal & Privacy). Plain text only; rendered with textContent. The same text is kept in
// TERMS.md and PRIVACY.md at the repository root.
//
// Bump LEGAL_VERSION whenever the text changes materially: everyone is asked to agree again.

export const LEGAL_VERSION = 3;
export const LEGAL_UPDATED = '1 December 2026';

export const LEGAL_SECTIONS = [
  {
    title: '1. Disclaimer',
    body: [
      'Kart Trainer is an independent, fan-made training game. It is not affiliated with, endorsed by, sponsored by or approved by any circuit, karting operator (including RUD / Racing Underdog and Autoplay Group Sdn. Bhd.), engine maker, kart manufacturer or motorsport body.',
      'Circuit, place, kart and engine names are used only to describe the real locations and karts represented. All trademarks and names belong to their owners. No logos or official artwork of any operator are used.',
      'Track layouts, kart performance, lap times and the driving guide are approximations made from public information and simulation. They will differ from the real circuit and real karts, and may change at any time.',
      'SAFETY: the game is not a safety briefing, driving instruction or a substitute for real experience. Do not rely on it to decide how to drive a real kart. Always follow the circuit’s rules, the safety briefing and the marshals’ instructions. Real karting carries a risk of serious injury.',
    ],
  },
  {
    title: '2. Terms of use',
    body: [
      'By playing you agree to these terms. If you do not agree, do not use the game. If you are under 18, please read these terms with a parent or guardian, who must agree on your behalf before you use online multiplayer.',
      'Licence: you may play the game for personal, non-commercial use. The original source code is published under the MIT licence; third-party software, map data and music keep their own licences (listed in third-party-licenses.txt next to the game). The main theme music (by lnplusmusic) is used under the Pixabay Content License and may not be extracted or redistributed on its own. The Sepang and KL layouts come from OpenStreetMap (© OpenStreetMap contributors, Open Database License).',
      'Conduct in online multiplayer: be respectful. Player names must not be offensive, hateful, sexual or impersonate another person or a business. Do not cheat, disrupt other players’ games, attack the service or attempt to obtain other players’ personal data. The host can end a race at any time.',
      'The game is provided free of charge, "as is" and "as available", without warranties of any kind, express or implied, including fitness for a particular purpose, accuracy or uninterrupted availability.',
      'To the fullest extent permitted by law, the developer is not liable for any indirect or consequential loss, or for any loss arising from reliance on the game when driving a real kart. Nothing in these terms excludes or limits liability that cannot be excluded or limited by law, including liability for death or personal injury caused by negligence, or your rights as a consumer.',
      'Rights holders: if you believe something in the game infringes your rights, open an issue on the project’s GitHub repository; it will be reviewed and, where appropriate, removed promptly.',
      'These terms may change. If they change materially you will be asked to agree again. These terms are governed by the laws of Singapore, without affecting any mandatory consumer protection you have under the law of the country where you live.',
    ],
  },
  {
    title: '3. Privacy notice',
    body: [
      'Summary: no account, no ads, no analytics, no tracking cookies. The developer does not receive your name, email, location or lap data. This notice is written with Singapore’s Personal Data Protection Act 2012 and Malaysia’s Personal Data Protection Act 2010 (as amended in 2024) in mind.',
      'Stored only on your device (browser local storage): your settings, records and ghost laps, your agreement to these terms, the player name you type for multiplayer, and, if "Learn from my driving" is on, profiles of your fastest laps (position on track and speed every 2 m, lap time). It is used only to run the game for you. It stays until you delete it: Settings → Delete my lap data, Records → Clear all records, or clear this site’s data in your browser.',
      'Learn from my driving: on by default because it only uses data on your device; turn it off any time in Settings or on the first-run screen, and delete the stored laps in Settings. Nothing is uploaded. If a shared community line is ever offered, it will be a separate, opt-in choice: you will be told exactly what is sent (anonymous lap profiles, no name or identifier), where it is stored and for how long, and nothing will be sent unless you switch it on.',
      'Online multiplayer (only when you choose Host or Join): your browser contacts the public PeerJS signalling server (0.peerjs.com) and a Google STUN server (stun.l.google.com) to find a route to the other players. Race data then goes between players’ browsers over WebRTC, directly where possible, otherwise through PeerJS relay servers in Europe or the United States. These third parties are outside the developer’s control and may be outside Singapore and Malaysia. They, and the other players, can see your IP address. Your player name, kart position and race results are shared with the other players in that race. Do not use your real full name as your player name if you do not want others to see it. The developer stores nothing from a race.',
      'Hosting: the game is served by GitHub Pages (GitHub, Inc., United States), which may log technical request data such as IP addresses under GitHub’s own privacy statement. The developer has no access to those logs.',
      'Your rights: because the developer holds no personal data about you, requests for access, correction, deletion or portability can be met directly on your device (Settings and Records). You may withdraw consent at any time by switching features off, deleting your data, or not using online multiplayer. For questions or complaints, open an issue on the project’s GitHub repository (do not post personal data there).',
      'Children: the game has no age gate. Children under 13 (Singapore) or under 18 (Malaysia) should use online multiplayer only with a parent or guardian’s consent.',
      'Security: data on your device is protected by your browser’s storage isolation; everything read back is validated. If the developer ever becomes aware of a security issue affecting players, it will be fixed and disclosed in the repository.',
      'Changes: this notice is versioned. Material changes will ask for your agreement again before you continue.',
    ],
  },
];
