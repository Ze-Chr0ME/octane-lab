'use strict';
// Trophy catalogue. `per(m)` adds up over matches, `start()` returns a step function for trophies that are not a sum,
// `extra` names a list of dates supplied by progress.js. Values never go down, so an unlocked tier stays unlocked.
const TIERS = Object.freeze([
  { id: 'copper', name: 'Copper', xp: 100 }, { id: 'silver', name: 'Silver', xp: 250 }, { id: 'gold', name: 'Gold', xp: 500 },
  { id: 'diamond', name: 'Diamond', xp: 1000 }, { id: 'titanium', name: 'Titanium', xp: 2500 },
]);
const kind = k => m => m.feats?.kinds?.[k];
const mech = k => m => m.me.mechanics?.[k];
const when = f => m => (f(m) ? 1 : 0);
// Every ball hit on the floor is a shot in Dropshot, so those would drown the real ones.
const shots = m => (m.playlist?.category === 'dropshot' ? 0 : m.me.shots || 0);
const minutes = m => (m.me.timePlayed || m.duration || 0) / 60;
const best = f => () => { let v = 0; return m => (v = Math.max(v, f(m) || 0)); };
const streak = () => { let run = 0, top = 0; return m => { if (m.won === true) top = Math.max(top, ++run); else if (m.won === false) run = 0; return top; }; };
const distinct = f => () => { const seen = new Set(); return m => { const v = f(m); if (v) seen.add(v); return seen.size; }; };
const localDay = m => { const d = new Date(m.date); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

const sum = per => ({ per });
const T = (group, id, name, desc, icon, tiers, rule, more = {}) => ({ id, group, name, desc, icon, tiers, ...rule, ...more });
const TROPHIES = [
  T('Scoring', 'goals', 'Goal Machine', 'Score goals', 'ball', [10, 50, 200, 500, 1500], sum(m => m.me.goals)),
  T('Scoring', 'shots', 'Trigger Happy', 'Take shots on goal', 'target', [50, 250, 1000, 3000, 8000], sum(shots)),
  T('Scoring', 'hatTricks', 'Hat Trick Hero', 'Score 3 or more goals in a match', 'hat', [1, 10, 30, 80, 200], sum(when(m => m.me.goals >= 3))),
  T('Scoring', 'aerialGoals', 'Air Force', 'Score aerial goals', 'wing', [5, 30, 100, 300, 800], sum(kind('aerialGoal'))),
  T('Scoring', 'longGoals', 'Sniper', 'Score from long range', 'scope', [3, 25, 80, 200, 500], sum(kind('longGoal'))),
  T('Scoring', 'powerShots', 'Heavy Hitter', 'Score with the ball at 130 km/h or more', 'bolt', [1, 10, 40, 120, 300], sum(kind('powerShot'))),
  T('Scoring', 'soloGoals', 'One-Car Army', 'Score alone, starting from your own half', 'car', [1, 10, 40, 120, 300], sum(kind('soloGoal'))),
  T('Scoring', 'otGoals', 'Sudden Death', 'Score the overtime winner', 'clock', [1, 5, 15, 40, 100], sum(kind('overtimeGoal'))),
  T('Scoring', 'zeroGoals', 'Buzzer Beater', 'Score with 0:00 on the clock', 'hourglass', [1, 3, 8, 20, 50], sum(kind('zeroSecondGoal'))),
  T('Scoring', 'sharp', 'Clinical', 'Win after scoring on half or more of at least 4 shots', 'scope', [1, 5, 20, 60, 150], sum(when(m => m.won && shots(m) >= 4 && m.me.goals / shots(m) >= 0.5))),
  T('Defence', 'saves', 'Safe Hands', 'Make saves', 'glove', [10, 50, 200, 500, 1500], sum(m => m.me.saves)),
  T('Defence', 'epicSaves', 'Miracle Worker', 'Make epic saves', 'shield', [3, 25, 80, 250, 700], sum(kind('epicSave'))),
  T('Defence', 'clutchSaves', 'Last Line', 'Save in the last 10 seconds or overtime while level or ahead', 'lock', [1, 5, 15, 40, 100], sum(kind('clutchSave'))),
  T('Defence', 'cleanSheets', 'Clean Sheet', 'Win without conceding', 'zero', [1, 10, 30, 80, 200], sum(when(m => m.won && m.score?.theirs === 0))),
  T('Defence', 'wall', 'Brick Wall', 'Make 5 or more saves in a match', 'wall', [1, 5, 20, 60, 150], sum(when(m => m.me.saves >= 5))),
  T('Defence', 'clears', 'Clearance Sale', 'Clear the ball', 'clear', [25, 150, 600, 2000, 5000], sum(mech('clears'))),
  T('Teamplay', 'assists', 'Playmaker', 'Set up goals', 'pass', [5, 30, 120, 350, 1000], sum(m => m.me.assists)),
  T('Teamplay', 'passing', 'Tiki-Taka', 'Take part in passing goals', 'link', [3, 25, 100, 300, 800], sum(kind('passingGoal'))),
  T('Teamplay', 'centers', 'Crossfire', 'Center the ball', 'center', [25, 150, 600, 2000, 5000], sum(mech('centers'))),
  T('Teamplay', 'mvp', 'Most Valuable', 'Be the top scorer of the winning team', 'star', [3, 20, 80, 250, 700], sum(when(m => m.feats?.mvp))),
  T('Teamplay', 'party', 'Squad Goals', 'Win while playing in a party', 'people', [3, 20, 80, 250, 700], sum(when(m => m.won && m.partySize > 1))),
  T('Teamplay', 'allround', 'Swiss Army Car', 'Get a goal, an assist and a save in one match', 'gear', [1, 15, 50, 150, 400], sum(when(m => m.me.goals && m.me.assists && m.me.saves))),
  T('Demolition', 'demos', 'Wrecking Ball', 'Demolish opponents', 'boom', [10, 50, 200, 600, 1500], sum(m => m.me.demos)),
  T('Demolition', 'multiDemos', 'Pile-Up', 'Demolish 2 or more cars in quick succession', 'link', [1, 8, 30, 100, 250], sum(kind('multiDemo'))),
  T('Demolition', 'demoGoals', 'Path Clearer', 'Demolish a car just before your team scores', 'car', [1, 10, 40, 120, 300], sum(kind('demoGoal'))),
  T('Demolition', 'demoed', 'Crash Test Dummy', 'Get demolished', 'target', [10, 50, 200, 600, 1500], sum(m => m.me.demosTaken)),
  T('Mechanics', 'aerialHits', 'Sky Walker', 'Hit the ball in the air', 'cloud', [25, 200, 800, 2500, 7000], sum(mech('aerialHits'))),
  T('Mechanics', 'flipResets', 'Reset Button', 'Get flip resets', 'reset', [1, 10, 50, 200, 600], sum(mech('flipResets'))),
  T('Mechanics', 'resetGoals', 'Showtime', 'Score after a flip reset', 'spark', [1, 5, 20, 60, 150], sum(kind('flipResetGoal'))),
  T('Mechanics', 'doubleTaps', 'Double Tap', 'Score off the backboard with two touches', 'double', [1, 5, 20, 60, 150], sum(kind('doubleTap'))),
  T('Mechanics', 'ceiling', 'Upside Down', 'Score ceiling shots', 'ceiling', [1, 5, 20, 60, 150], sum(kind('ceilingShot'))),
  T('Mechanics', 'bicycle', 'Over the Top', 'Score bicycle goals', 'reset', [1, 5, 25, 80, 200], sum(kind('bicycleGoal'))),
  T('Mechanics', 'touches', 'Ball Hog', 'Touch the ball', 'ball', [250, 1500, 6000, 20000, 50000], sum(m => m.me.touches)),
  T('Mechanics', 'kickoffs', 'First on the Ball', 'Go for the kickoff and win the first touch', 'flag', [10, 75, 300, 900, 2500], sum(m => m.kickoffs?.wentFirst)),
  T('Boost & speed', 'distance', 'Road Trip', 'Drive kilometres', 'road', [50, 300, 1200, 4000, 10000], sum(m => (m.me.movement?.distance || 0) / 1e5), { unit: 'km' }),
  T('Boost & speed', 'supersonic', 'Sound Barrier', 'Spend minutes at supersonic speed', 'speed', [10, 60, 240, 800, 2000], sum(m => minutes(m) * (m.me.movement?.pctSupersonic || 0) / 100), { unit: 'min' }),
  T('Boost & speed', 'airtime', 'Frequent Flyer', 'Spend minutes off the ground', 'wing', [30, 180, 700, 2000, 5000], sum(m => minutes(m) * ((m.me.movement?.pctLowAir || 0) + (m.me.movement?.pctHighAir || 0)) / 100), { unit: 'min' }),
  T('Boost & speed', 'boost', 'Gas Guzzler', 'Burn full tanks of boost', 'flame', [100, 1500, 6000, 18000, 45000], sum(m => minutes(m) * (m.me.boost?.bpm || 0) / 100), { unit: 'tanks' }),
  T('Boost & speed', 'bigPads', 'Big Spender', 'Pick up big boost pads', 'pad', [100, 1500, 6000, 18000, 45000], sum(m => m.me.boost?.bigPads)),
  T('Boost & speed', 'stolen', 'Boost Thief', "Take big pads on the opponents' half", 'mask', [25, 200, 800, 2500, 6000], sum(m => m.me.boost?.stolen)),
  T('Career', 'matches', 'Regular', 'Play matches', 'cal', [10, 75, 250, 750, 2000], sum(() => 1)),
  T('Career', 'wins', 'Winner', 'Win matches', 'cup', [5, 50, 150, 400, 1000], sum(when(m => m.won))),
  T('Career', 'streak', 'On Fire', 'Win matches in a row', 'flame', [3, 5, 8, 12, 20], { start: streak }),
  T('Career', 'comebacks', 'Never Give Up', 'Win after being 2 or more goals behind', 'back', [1, 8, 25, 75, 200], sum(when(m => m.won && m.feats?.maxDeficit >= 2))),
  T('Career', 'otWins', 'Overtime Specialist', 'Win in overtime', 'clock', [1, 10, 40, 120, 300], sum(when(m => m.won && m.overtime))),
  T('Career', 'hours', 'Marathon', 'Spend hours in matches', 'hourglass', [2, 10, 40, 120, 300], sum(m => minutes(m) / 60), { unit: 'h', digits: 1 }),
  T('Career', 'dominant', 'Lobby Boss', 'Finish a match with a rating of 2.00 or more', 'crown', [1, 15, 50, 150, 400], sum(when(m => m.me.rating >= 2))),
  T('Career', 'bigScore', 'High Roller', 'Reach a high score in one match', 'dice', [400, 700, 1000, 1300, 1600], { start: best(m => m.me.score) }, { unit: 'points' }),
  T('Career', 'modes', 'Jack of All Modes', 'Play different playlists', 'grid', [2, 4, 6, 8, 10], { start: distinct(m => m.playlist?.name) }),
  T('Career', 'days', 'Daily Driver', 'Play on different days', 'cal', [5, 25, 75, 200, 500], { start: distinct(localDay) }),
  T('Career', 'challenges', 'Challenger', 'Complete weekly challenges', 'check', [3, 15, 50, 120, 300], { extra: 'challenges' }),
];
module.exports = { TROPHIES, TIERS, shots };
