'use strict';
// Weekly challenge pool. `value(list)` gets the week's matches so far, oldest first. Changing an id or the pool changes
// which challenges past weeks had, and so the XP they gave.
const sum = f => list => list.reduce((s, m) => s + (f(m) || 0), 0);
const count = f => list => list.filter(f).length;
const top = f => list => list.reduce((s, m) => Math.max(s, f(m) || 0), 0);
const streak = list => { let run = 0, best = 0; for (const m of list) { if (m.won === true) best = Math.max(best, ++run); else if (m.won === false) run = 0; } return best; };
module.exports = [
  { id: 'win8', group: 'win', text: 'Win 8 matches', target: 8, value: count(m => m.won) },
  { id: 'streak3', group: 'win', text: 'Win 3 matches in a row', target: 3, value: streak },
  { id: 'play12', group: 'win', text: 'Play 12 matches', target: 12, value: count(() => true) },
  { id: 'goals15', group: 'score', text: 'Score 15 goals', target: 15, value: sum(m => m.me.goals) },
  { id: 'hat2', group: 'score', text: 'Score 3 or more goals in 2 matches', target: 2, value: count(m => m.me.goals >= 3) },
  { id: 'aerial4', group: 'score', text: 'Score 4 aerial goals', target: 4, value: sum(m => m.feats?.kinds?.aerialGoal) },
  { id: 'long3', group: 'score', text: 'Score 3 long-range goals', target: 3, value: sum(m => m.feats?.kinds?.longGoal) },
  { id: 'saves15', group: 'defend', text: 'Make 15 saves', target: 15, value: sum(m => m.me.saves) },
  { id: 'save4', group: 'defend', text: 'Make 4 saves in one match', target: 4, value: top(m => m.me.saves) },
  { id: 'epic3', group: 'defend', text: 'Make 3 epic saves', target: 3, value: sum(m => m.feats?.kinds?.epicSave) },
  { id: 'clean2', group: 'defend', text: 'Win 2 matches without conceding', target: 2, value: count(m => m.won && m.score?.theirs === 0) },
  { id: 'assist8', group: 'team', text: 'Set up 8 goals', target: 8, value: sum(m => m.me.assists) },
  { id: 'mvp3', group: 'team', text: 'Be MVP 3 times', target: 3, value: count(m => m.feats?.mvp) },
  { id: 'round3', group: 'team', text: 'Get a goal, an assist and a save in 3 matches', target: 3, value: count(m => m.me.goals && m.me.assists && m.me.saves) },
  { id: 'demo10', group: 'chaos', text: 'Demolish 10 opponents', target: 10, value: sum(m => m.me.demos) },
  { id: 'demo3', group: 'chaos', text: 'Demolish 3 cars in one match', target: 3, value: top(m => m.me.demos) },
  { id: 'steal25', group: 'chaos', text: "Take 25 big pads on the opponents' half", target: 25, value: sum(m => m.me.boost?.stolen) },
  { id: 'kick20', group: 'chaos', text: 'Win the first touch on 20 kickoffs', target: 20, value: sum(m => m.kickoffs?.wentFirst) },
];
