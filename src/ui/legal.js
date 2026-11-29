// Disclaimer, terms of use and privacy notice shown on first launch and from the main menu
// (Legal & Privacy). Plain text only; rendered with textContent.
//
// Bump LEGAL_VERSION whenever the text changes materially: everyone is asked to agree again.

export const LEGAL_VERSION = 1;
export const LEGAL_UPDATED = '29 November 2026';

export const LEGAL_SECTIONS = [
  {
    title: 'Disclaimer',
    body: [
      'Kart Trainer is a fan-made training game. It is not affiliated with, endorsed by or sponsored by any circuit, karting operator or kart manufacturer. Circuit names are used only to describe the real places the layouts represent.',
      'Track layouts, kart performance and lap times are approximations made from public information. They will differ from the real circuit and real karts.',
      'The game is not a substitute for a safety briefing, instruction from track staff or real driving experience. Always follow the circuit’s rules and the marshals’ instructions. Real karting carries a risk of injury.',
      'The game is provided "as is", without warranties of any kind. To the extent the law allows, the author is not liable for any loss or injury arising from its use.',
    ],
  },
  {
    title: 'Terms of use',
    body: [
      'You may play the game for personal, non-commercial use.',
      'Online multiplayer: be respectful. Player names must not be offensive or impersonate someone else. Do not try to disrupt, cheat in or attack other players’ games.',
      'Third-party content keeps its own licence: the main theme music is used under the Pixabay Content License, and the Sepang and KL layouts come from OpenStreetMap (© OpenStreetMap contributors, ODbL).',
      'These terms may change. If they change materially you will be asked to agree again.',
    ],
  },
  {
    title: 'Privacy',
    body: [
      'No account, no ads, no analytics, no cookies. The game does not collect your name, email or location.',
      'Stored on this device only (browser local storage): your settings, best laps and ghosts, the player name you type for multiplayer, and, if "Learn from my driving" is on, your fastest lap profiles. You can delete them any time in Settings (Delete my lap data / Reset records), or by clearing this site’s data in your browser.',
      'Learn from my driving (on by default, can be turned off any time in Settings): while you drive clean laps, your position on the track and your speed are sampled every 2 m. The fastest laps are used to improve the optimal line, the brake markers and the coach for you. This data stays on this device; nothing is uploaded. If a shared community line is added in the future it will only send anonymous lap profiles (track, kart, positions, speeds, lap time; no name or identifier), and you will be asked to agree again before anything is shared.',
      'Online multiplayer (only when you choose Host or Join): the game connects to the public PeerJS server (0.peerjs.com) to find other players. After that, game data goes directly between players’ browsers over WebRTC. Your player name and kart positions are sent to the other players in the race, and, as with any peer-to-peer connection, they and the PeerJS server can see your IP address.',
      'The game is hosted on GitHub Pages; GitHub may log basic request data (such as IP addresses) as described in GitHub’s privacy statement.',
      'Contact: open an issue on the project’s GitHub repository.',
    ],
  },
];
