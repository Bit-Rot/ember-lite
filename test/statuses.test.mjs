import assert from 'node:assert/strict';
import test from 'node:test';
import {foes} from '../encounters.mjs';
import {Game,seededRandom} from '../game.mjs';

function setup(key, relics = [], pools = [key]) {
  const game = new Game(seededRandom('effects'));
  game.deck = pools.map(entry => game.makeCard(entry));
  for (const relic of relics) game.addRelic(relic);
  game.startBattle('sludge');
  const battle = game.battle;
  battle.enemies[0].hp = 250;
  const index = battle.hand.findIndex(card => card?.key === key);
  return {game,battle,index,card:battle.hand[index],enemy:battle.enemies[0]};
}

test('status intents resolve after refill, freeze the highest ties in roll order and keep Blind off Frozen dice', () => {
  const {game,battle} = setup('strike',['opening','emberCore','forgeCore'],Array(7).fill('strike'));
  assert.equal(battle.dice.length,6);
  const {moves} = foes['mortar-abbot'];
  const moveIndex = moves.findIndex(move => move.status?.id === 'stunned');
  game.startBattle('mortar-abbot');
  const next = game.battle;
  next.enemies[0].next = moveIndex;
  next.waiting.add(0);
  next.exerted.push(game.deck.at(-1));
  next.hand[0] = null;
  const faces = [.99,.99,.8,0,0.34];
  game.rng = () => faces.shift() ?? 0;
  next.statusQueue.push({id:'blind',count:5},{id:'frozen',count:2},{id:'cursed',count:6});
  game.endTurn();
  assert.equal(next.hand.filter(Boolean).length,6);
  assert.ok(next.hand[0].statuses.includes('cursed'));
  assert.equal(next.hand.filter(card => card.statuses.includes('stunned')).length,3);
  assert.deepEqual(next.dice.map(die => die.value),[1,1,5,1,3]);
  assert.deepEqual(next.dice.map(die => die.statuses),[['frozen'],['frozen'],['blind'],['blind'],['blind']]);
  assert.deepEqual(next.statusQueue,[]);
});

test('Cursed spends a reusable card on fizzle, resolves on the other half, and expires on an unplayed card', () => {
  const {game,battle,index,card,enemy} = setup('dagger',[],['dagger','defend']);
  game.rng = () => .49;
  card.statuses.push('cursed');
  const die = game.addDie(2);
  const hp = enemy.hp;
  assert.ok(game.placeDie(die.id,index,0));
  assert.ok(game.play(index));
  assert.notEqual(battle.hand[index],card);
  assert.equal(game.findDie(die.id),null);
  assert.equal(enemy.hp,hp);
  const other = setup('dagger');
  other.game.rng = () => .5;
  other.card.statuses.push('cursed');
  assert.ok(other.game.placeDie(other.game.addDie(3).id,other.index,0));
  assert.ok(other.game.play(other.index));
  assert.equal(other.enemy.hp,247);
  assert.equal(other.battle.hand[other.index],other.card);
  const defend = battle.hand.find(hand => hand?.key === 'defend');
  defend.statuses.push('cursed');
  game.endTurn();
  assert.deepEqual(defend.statuses,[]);
});

test('card Burn and die Burn trigger on use, and a stun payment spends only the die', () => {
  const {game,battle,index,card,enemy} = setup('strike');
  card.statuses.push('stunned','cardBurn');
  const payment = game.addDie(4,['dieBurn','ghost','blind']);
  assert.equal(game.placeDie(payment.id,index,0),false);
  assert.ok(game.placeDie(payment.id,index,-1));
  assert.equal(game.hp,46);
  assert.equal(battle.hand[index],card);
  assert.deepEqual(card.statuses,['cardBurn']);
  assert.equal(battle.exhaust.length,0);
  assert.equal(game.findDie(payment.id),null);
  const attack = game.addDie(4,['dieBurn']);
  assert.ok(game.placeDie(attack.id,index,0));
  assert.ok(game.returnDie(attack.id));
  assert.equal(game.hp,46);
  assert.ok(game.placeDie(attack.id,index,0));
  assert.ok(game.play(index));
  assert.equal(game.hp,42);
  assert.equal(enemy.hp,246);
});

test('Blind hides matching validity until both dice are committed, and Ghost exhaust overrides Exert', () => {
  const {game,battle,index,card,enemy} = setup('sine-wave');
  const first = game.addDie(2);
  const blind = game.addDie(6,['blind','ghost','dieBurn']);
  assert.ok(game.placeDie(first.id,index,0));
  assert.ok(game.placeDie(blind.id,index,1));
  assert.ok(game.returnDie(blind.id));
  assert.equal(game.hp,48);
  assert.ok(game.placeDie(blind.id,index,1));
  assert.ok(game.play(index));
  assert.equal(game.hp,46);
  assert.equal(enemy.hp,250);
  assert.match(battle.line,/Blind/);
  assert.equal(game.findDie(blind.id),null);
  assert.equal(game.findDie(first.id),null);
  assert.equal(battle.exhaust[0],card);
  assert.equal(battle.waiting.size,0);
  const match = setup('sine-wave');
  assert.ok(match.game.placeDie(match.game.addDie(4,['blind']).id,match.index,0));
  assert.ok(match.game.placeDie(match.game.addDie(4).id,match.index,1));
  assert.ok(match.game.play(match.index));
  assert.equal(match.battle.exerted[0].key,'sine-wave');
  assert.ok(match.battle.waiting.has(match.index));
});

test('masked countdowns commit without exposing pips and banking triggers Burn and Ghost', () => {
  const first = setup('boulder',['chemical']);
  const {game,index,card,battle} = first;
  assert.ok(game.placeDie(game.addDie(1,['blind']).id,index,0));
  assert.equal(game.remaining(card),null);
  assert.ok(game.play(index));
  assert.equal(card.charge,3);
  assert.equal(game.remaining(card),7);
  assert.equal(battle.hand[index],card);
  assert.ok(game.placeDie(game.addDie(4,['dieBurn','ghost']).id,index,0));
  game.endTurn();
  assert.equal(game.hp,42);
  assert.equal(battle.exhaust[0],card);
  assert.equal(first.enemy.hp,250);

  const reusable = setup('pea-shooter');
  assert.ok(reusable.game.placeDie(reusable.game.addDie(6,['ghost']).id,reusable.index,0));
  assert.ok(reusable.game.play(reusable.index));
  assert.equal(reusable.enemy.hp,248);
  assert.equal(reusable.battle.exhaust[0],reusable.card);
  assert.equal(reusable.battle.hand[reusable.index],null);
});

test('reroll preserves non-Frozen effects and carrying preserves all unspent pips with no old statuses', () => {
  const {game,battle,index} = setup('strike',['reserve']);
  battle.dice = [];
  const frozen = game.addDie(1,['frozen','dieBurn','ghost']);
  assert.ok(game.placeDie(frozen.id,index,0));
  game.rng = () => .9;
  const rerolled = game.reroll(frozen.id);
  assert.equal(rerolled.value,6);
  assert.deepEqual(rerolled.statuses,['dieBurn','ghost']);
  assert.equal(game.hp,48);
  const blind = game.addDie(4,['blind']);
  assert.ok(game.placeDie(blind.id,index,0));
  game.addDie(3);
  game.endTurn();
  assert.deepEqual(battle.dice.slice(3).map(die => [die.value,die.statuses]),[[6,[]],[3,[]],[4,[]]]);
  assert.equal(game.hp,44);
});
