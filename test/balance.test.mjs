import assert from 'node:assert/strict';
import test from 'node:test';
import {characters} from '../content.mjs';
import {playthrough} from './pilot.mjs';

test('seeded campaigns finish with both classes under exploration and combat-heavy routing', () => {
  for (const character of Object.keys(characters)) {
    for (const aggressive of [false,true]) {
      const results = Array.from({length:24},(_,i) => playthrough('ember-' + i,character,{aggressive}));
      const wins = results.filter(({game}) => game.phase === 'victory');
      const deepest = Object.fromEntries([1,2,3].map(act =>
        [act,results.filter(({game}) => game.act === act).length]));
      const fights = results.flatMap(({fought}) => fought);
      const count = kind => fights.filter(fight => fight.kind === kind).length;
      const meanHp = Math.round(wins.reduce((sum,{game}) => sum+game.hp,0)/wins.length);
      console.log(JSON.stringify({character,aggressive,runs:results.length,wins:wins.length,deepest,
        normal:count('normal'),elite:count('elite'),meanWinningHp:meanHp}));
      assert.ok(wins.length > 0);
      for (const {fought} of wins) {
        assert.deepEqual(fought.filter(fight => fight.kind === 'boss').map(fight => [fight.turn,fight.openingDice]),
          [[16,3],[32,4],[48,5]]);
      }
    }
  }
});
