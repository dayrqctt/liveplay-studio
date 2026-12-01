import { LivePlayGameClient } from '@liveplay/game-sdk';
import { z } from 'zod';
import {
  advanceRound,
  catchSignal,
  lanes,
  queueAudienceLane,
  queueBonus,
  startRound,
  targetProgress,
  timeLeft,
  type Lane,
  type Round,
} from './round.js';

function element<T extends HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error('Missing game element ' + selector);
  return node;
}

const start = element<HTMLButtonElement>('#start-round');
const play = element<HTMLButtonElement>('#play-solo');
const form = element<HTMLFormElement>('#game-connection');
const disconnect = element<HTMLButtonElement>('#disconnect');
const sessionInput = element<HTMLInputElement>('#session-id');
const credentialInput = element<HTMLInputElement>('#credential');
const score = element('#score');
const misses = element('#misses');
const clock = element('#clock');
const target = element('#signal');
const gameState = element('#game-state');
const catchCue = element('#catch-cue');
const connectionState = element('#connection-state');
const lanesButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-lane]'));

const sessionId = z.uuid();
const points = z.strictObject({ amount: z.number().int().min(1).max(10) });
const bonus = z.strictObject({ entityType: z.literal('bonus') });
const audienceLane = z.strictObject({
  name: z.literal('select_lane'),
  lane: z.enum(['left', 'center', 'right']),
});
const laneByName = { left: 0, center: 1, right: 2 } as const;
let round: Round | undefined;
let client: LivePlayGameClient | undefined;
let announcedDrop: number | undefined;

function write(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function activeRound(now: number): Round {
  if (!round || timeLeft(round, now) === 0) throw new Error('No Signal Catch round is active');
  return round;
}

function render(now: number): void {
  if (!round) return;
  advanceRound(round, now);
  const remaining = timeLeft(round, now);
  write(score, String(round.score));
  write(misses, String(round.misses));
  write(clock, String(Math.ceil(remaining / 1000)));
  target.hidden = !round.target;
  if (round.target) {
    const progress = targetProgress(round.target, now);
    target.style.left = (round.target.lane / 3) * 100 + 100 / 6 + '%';
    target.style.top = 6 + progress * 84 + '%';
    target.dataset['window'] = String(progress >= 0.55);
    target.classList.toggle('bonus', round.target.bonus);
    if (progress >= 0.55 && announcedDrop !== round.target.startsAt) {
      announcedDrop = round.target.startsAt;
      write(catchCue, (round.target.bonus ? 'Bonus: ' : 'Catch: ') + lanes[round.target.lane]);
    }
    write(target, round.target.bonus ? '+3' : '+1');
  }
  if (remaining === 0) {
    start.disabled = false;
    play.hidden = true;
    lanesButtons.forEach((button) => {
      button.disabled = true;
    });
    write(gameState, 'Round complete. Score ' + round.score + '.');
    return;
  }
  requestAnimationFrame(render);
}

function choose(lane: Lane): void {
  if (!round || timeLeft(round, performance.now()) === 0) return;
  if (catchSignal(round, lane, performance.now())) {
    write(gameState, 'Caught a signal in the ' + lanes[lane].toLowerCase() + ' lane.');
  }
}

start.addEventListener('click', () => {
  round = startRound(performance.now());
  announcedDrop = undefined;
  catchCue.textContent = '';
  start.disabled = true;
  play.hidden = false;
  lanesButtons.forEach((button) => {
    button.disabled = false;
  });
  lanesButtons[1]?.focus();
  write(gameState, 'Round started.');
  requestAnimationFrame(render);
});

play.addEventListener('click', () => {
  lanesButtons[1]?.focus();
});
lanesButtons.forEach((button, index) => {
  if (index === 0 || index === 1 || index === 2) {
    button.addEventListener('click', () => choose(index));
  }
});

const keyLanes = { ArrowLeft: 0, ArrowDown: 1, ArrowRight: 2 } as const;
document.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!(event.target instanceof HTMLButtonElement) || !event.target.matches('[data-lane]')) return;
  if (!Object.hasOwn(keyLanes, event.key)) return;
  event.preventDefault();
  const lane = keyLanes[event.key as keyof typeof keyLanes];
  lanesButtons[lane]?.focus();
  choose(lane);
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (client) return;
  const id = sessionId.safeParse(sessionInput.value.trim());
  const credential = credentialInput.value.trim();
  if (!id.success || !credential) {
    write(connectionState, 'Enter a valid session ID and scoped game credential.');
    return;
  }
  credentialInput.value = '';
  const connectedClient = new LivePlayGameClient({
    url: location.origin,
    credential,
    handshake: {
      protocolVersion: '1.0.0',
      gameId: 'signal-catch',
      sessionId: id.data,
      gameVersion: '1.0.0',
      clientId: 'signal-catch-browser',
      clientName: 'Signal Catch',
      clientVersion: '1.0.0',
    },
    log: (level) => {
      if (client !== connectedClient) return;
      write(
        connectionState,
        level === 'debug'
          ? 'Audience connected.'
          : 'Audience disconnected. Reconnecting if the session is available.',
      );
    },
  });
  connectedClient.onCommand('add_score', points, ({ amount }) => {
    const current = activeRound(performance.now());
    current.score += amount;
    write(gameState, 'Audience added ' + amount + ' points.');
  });
  connectedClient.onCommand('spawn_entity', bonus, () => {
    const now = performance.now();
    if (!queueBonus(activeRound(now), now)) throw new Error('No space for another bonus signal');
    write(gameState, 'Audience queued a bonus signal.');
  });
  connectedClient.onCommand('custom_game_event', audienceLane, ({ lane }) => {
    const now = performance.now();
    if (!queueAudienceLane(activeRound(now), laneByName[lane], now)) {
      throw new Error('The next signal has no available lane choice');
    }
    write(gameState, 'Audience chose ' + lanes[laneByName[lane]] + ' for the next signal.');
  });
  client = connectedClient;
  form.hidden = true;
  disconnect.hidden = false;
  write(connectionState, 'Connecting audience session…');
  connectedClient.connect();
});

function closeConnection(): void {
  const previous = client;
  client = undefined;
  previous?.dispose();
}

disconnect.addEventListener('click', () => {
  closeConnection();
  disconnect.hidden = true;
  form.hidden = false;
  credentialInput.focus();
  write(connectionState, 'Solo play.');
});
window.addEventListener('pagehide', () => {
  closeConnection();
  disconnect.hidden = true;
  form.hidden = false;
  credentialInput.value = '';
  write(connectionState, 'Solo play.');
});
