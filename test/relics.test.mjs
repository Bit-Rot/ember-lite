import assert from 'node:assert/strict';
import test from 'node:test';
import {cards} from '../content.mjs';
import {Game,seededRandom} from '../game.mjs';
import {ordinaryRelics} from '../relics.mjs';

function run(keys = [],deck = ['strike','strike','defend','defend']) {
  const game = new Game(seededRandom('relic-hooks'));
  game.deck = deck.map(key => game.makeCard(key));
  for (const key of keys) assert.ok(game.addRelic(key));
  return game;
}

test('all pickup and rest relics apply once to the right stats or card types', () => {
  assert.equal(ordinaryRelics.length,29);
  const game = run();
  game.hp = 20;
  for (const key of ordinaryRelics) assert.ok(game.addRelic(key));
  assert.equal(new Set(game.relics).size,29);
  assert.equal(game.hp,37);
  assert.equal(game.maxHp,65);
  assert.equal(game.gold,249);
  for (const type of ['attack','skill']) {
    assert.equal(game.deck.filter(card => cards[card.key].type === type && card.up).length,2);
  }
  for (const key of ordinaryRelics) assert.equal(game.addRelic(key),false);
  assert.equal(game.gold,249);
  assert.equal(game.hp,37);
  assert.equal(game.restAmount(),24);
  game.phase = 'camp';
  assert.ok(game.camp(true));
  assert.equal(game.hp,61);
  assert.equal(game.camp(true),false);
});

test('opening effects stack and clear or decay at the correct point', () => {
  const game = run(['iron','tendon','leather','footing','thorns','bramble','bulwark','balm',
    'scales','hush','fracture','volley','spark','opening','polish']);
  game.hp = 38;
  game.startBattle('sludge');
  const {battle} = game;
  const [enemy] = battle.enemies;
  assert.equal(game.hp,40);
  assert.equal(battle.block,7);
  assert.equal(battle.plating,2);
  assert.equal(battle.strength,2);
  assert.equal(battle.dexterity,2);
  assert.equal(battle.thorns,5);
  assert.equal(enemy.hp,enemy.maxHp-7);
  enemy.hp += 30;
  assert.equal(enemy.weak,1);
  assert.equal(enemy.vulnerable,1);
  assert.equal(battle.dice.length,4);
  assert.equal(battle.hand.filter(card => card?.up).length,4);
  assert.equal(game.deck.filter(card => card.up).length,0);
  const index = battle.hand.findIndex(card => card?.key === 'strike');
  game.placeDie(game.addDie(4).id,index,0);
  game.play(index);
  assert.equal(battle.hand[index].up,false);
  assert.equal(enemy.hp,enemy.maxHp+11);
  game.endTurn();
  assert.equal(battle.block,2);
  assert.equal(battle.dice.length,3);
  assert.equal(enemy.weak,0);
  assert.equal(enemy.vulnerable,0);
  game.endTurn();
  assert.equal(battle.plating,1);
  assert.equal(battle.block,1);
});

test('third-turn bonuses stack, and Skipping Flint fires once per three attacks within one turn', () => {
  const game = run(['cycle','dice','rhythm','patience','ricochet']);
  game.startBattle('sludge');
  const {battle} = game;
  const enemy = battle.enemies[0];
  enemy.hp = 200;
  const remainingHp = enemy.hp - battle.dice.reduce((sum,die) => sum+die.value,0) - 3;
  for (let i = 0; i < 3; i++) {
    const index = battle.hand.findIndex(card => card?.key === 'strike');
    assert.ok(game.placeDie(battle.dice[0].id,index,0));
    assert.ok(game.play(index));
  }
  assert.equal(enemy.hp,remainingHp);
  game.endTurn();
  assert.equal(battle.dice.length,3);
  assert.equal(battle.attacks,0);
  assert.equal(battle.rerolls,1);
  game.endTurn();
  assert.equal(battle.dice.length,6);
  assert.equal(battle.rerolls,2);
  assert.equal(enemy.hp,remainingHp);
});
