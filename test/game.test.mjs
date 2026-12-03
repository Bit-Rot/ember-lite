import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {accepts, countdownTarget, enemyIntent, Game, seededRandom, slotRules} from '../game.mjs';
import {cards, characters, route} from '../content.mjs';

function run(seed = 'test') { return new Game(seededRandom(seed)); }

test('every playable card has a distinct WebP illustration', () => {
  const hashes = new Map();
  for (const [key, card] of Object.entries(cards)) {
    const art = readFileSync(new URL('../assets/cards/' + key + '.webp',import.meta.url));
    assert.equal(art.toString('ascii',8,12),'WEBP',card.name);
    const hash = createHash('sha256').update(art).digest('hex');
    assert.ok(!hashes.has(hash),card.name + ' shares artwork with ' + hashes.get(hash));
    hashes.set(hash,card.name);
  }
});

function draft(game) {
  for (const key of game.draft.slice(0, 3)) game.selectDraft(key);
  assert.equal(game.confirmDraft(),true);
}

function equip(game, key, up = false, index = 0) {
  const original = game.makeCard(key,up);
  game.deck.push(original);
  game.battle.draw.push(original);
  game.fill(index);
  return game.battle.hand[index];
}

function dice(game, ...values) {
  game.battle.dice = [];
  return values.map(value => game.addDie(value));
}

function victory(game) {
  const battle = game.battle;
  for (const foe of battle.enemies) { foe.hp = 1; foe.block = 0; }
  equip(game,'whirlwind');
  const [die] = dice(game,6);
  assert.equal(game.placeDie(die.id,0,0),true);
  assert.equal(game.play(0),true);
}

test('draft has ten distinct cards and deals six slots only after three selections', () => {
  const game = run();
  assert.equal(new Set(game.draft).size,10);
  assert.equal(game.draft.filter(key => cards[key].rarity === 'common').length,7);
  assert.equal(game.draft.filter(key => cards[key].rarity === 'uncommon').length,3);
  assert.equal(game.confirmDraft(),false);
  draft(game);
  assert.equal(game.deck.length,12);
  assert.equal(game.battle.hand.filter(Boolean).length,6);
  assert.equal(game.battle.dice.length,3);
  assert.equal(game.battle.rerolls,1);
});

test('face validation, removable matching dice, and replacement without end-turn discard', () => {
  for (const [rule, yes, no] of [['O',3,2],['E',4,3],['4+',4,3],['3-',3,4],['6',6,5]]) {
    assert.equal(accepts(rule,yes),true);
    assert.equal(accepts(rule,no),false);
  }
  const game = run();
  draft(game);
  const angry = equip(game,'angry',true);
  const [first, second, mismatch] = dice(game,2,2,3);
  assert.equal(game.placeDie(first.id,0,0),true);
  assert.equal(game.placeDie(mismatch.id,0,1),false);
  assert.equal(game.ready(angry),false);
  assert.equal(game.placeDie(second.id,0,1),true);
  assert.equal(game.returnDie(first.id),true);
  assert.equal(game.ready(angry),false);
  assert.equal(game.placeDie(first.id,0,0),true);
  assert.equal(game.play(0),true);
  assert.notEqual(game.battle.hand[0].id,angry.id);
  assert.equal(game.battle.dice.length,1);
  assert.equal(game.battle.exhaust[0].id,angry.id);
  const after = game.battle.hand.map(card => card.id);
  game.endTurn();
  assert.deepEqual(game.battle.hand.map(card => card.id),after);
  assert.equal(game.battle.strength,3);
  assert.equal(game.battle.weak,1);
});

test('countdown banks across turns, allows detaching and accounts for Chemical X', () => {
  const game = run();
  game.addRelic('chemical');
  draft(game);
  const boulder = equip(game,'boulder');
  const [die] = dice(game,4);
  game.placeDie(die.id,0,0);
  assert.equal(game.remaining(boulder),4);
  game.returnDie(die.id);
  assert.equal(game.remaining(boulder),10);
  game.placeDie(die.id,0,0);
  game.endTurn();
  assert.equal(boulder.charge,6);
  assert.equal(boulder.sockets[0].length,0);
  const [overflow] = dice(game,5);
  game.placeDie(overflow.id,0,0);
  assert.equal(game.ready(boulder),true);
  game.play(0);
  assert.equal(game.battle.dice.length,0);
  assert.equal(game.battle.enemies[0].weak,1);
  assert.equal(game.battle.enemies[0].vulnerable,1);
});

test('split preserves positive pip totals and reroll of a slotted die spends its use', () => {
  const game = run();
  draft(game);
  equip(game,'splitter',true);
  equip(game,'defend',false,1);
  const [one, five] = dice(game,1,5);
  assert.equal(game.placeDie(one.id,0,0),false);
  assert.equal(game.placeDie(five.id,0,0),true);
  game.play(0);
  assert.deepEqual(game.battle.dice.map(die => die.value),[1,2,3]);
  assert.equal(game.battle.rerolls,2);
  game.placeDie(one.id,1,0);
  game.battle.powers.calculus = 1;
  assert.ok(game.reroll(one.id));
  assert.equal(game.battle.rerolls,1);
  assert.equal(game.battle.tempStrength,1);
  assert.equal(game.battle.hand[1].sockets[0].length,0);
});

test('Reset holds turn resolution until the selected card discards and returns its dice', () => {
  const game = run();
  draft(game);
  equip(game,'reset');
  const victim = equip(game,'defend',false,1);
  const [cost, returned] = dice(game,2,3);
  game.placeDie(cost.id,0,0);
  game.placeDie(returned.id,1,0);
  game.play(0);
  assert.equal(game.endTurn(),false);
  assert.equal(game.confirmDiscard(),false);
  assert.equal(game.toggleDiscard(1),true);
  assert.equal(game.confirmDiscard(),true);
  assert.equal(game.battle.pending,null);
  assert.ok(game.battle.dice.includes(returned));
  assert.notEqual(game.battle.hand[1].id,victim.id);
});

test('shop refunds cancelled selection, freezes its offer and consumes one pick for two commons', () => {
  const game = run();
  game.room = 3;
  game.advance();
  game.shop.options = ['upgraded','common','upgrade'];
  game.takeWare('upgraded');
  const offer = game.choice.options;
  game.cancelChoice();
  assert.equal(game.shop.left,2);
  game.takeWare('upgraded');
  assert.equal(game.choice.options,offer);
  game.choose(offer[0]);
  assert.equal(game.deck.at(-1).up,true);
  assert.equal(game.shop.left,1);
  game.takeWare('common');
  game.choose(game.choice.options[0]);
  assert.equal(game.cancelChoice(),false);
  assert.equal(game.shop.left,1);
  game.choose(game.choice.options[0]);
  assert.equal(game.shop.left,0);
  assert.equal(game.takeWare('upgrade'),false);
});

test('standard combat rarity offsets change on generated offers, not on shop or event rolls', () => {
  const game = run();
  game.rng = () => 0;
  const first = game.reward('normal');
  assert.deepEqual(first.map(key => cards[key].rarity),['uncommon','uncommon','uncommon']);
  assert.equal(game.rareOffset,-2);
  game.reward('shop');
  game.reward('event');
  assert.equal(game.rareOffset,-2);
  const next = game.reward('normal');
  assert.equal(cards[next[0]].rarity,'rare');
  assert.equal(game.rareOffset,-3);
});

test('fixed act progresses through all nine rooms and honors scripted enemy moves', () => {
  const game = run('full-act');
  assert.equal(route.length,9);
  draft(game);
  assert.equal(game.battle.enemies[0].key,'sludge');
  assert.deepEqual(enemyIntent(game.battle.enemies[0]),{damage:4,weak:1});
  victory(game);
  game.takeReward(game.rewardCards[0]);
  assert.equal(game.battle.enemies[0].key,'gremlin');
  game.endTurn();
  assert.equal(enemyIntent(game.battle.enemies[0]).times,4);
  victory(game);
  game.takeReward();
  assert.equal(game.phase,'event');
  game.takeEvent(game.event.options[0][2]);
  if (game.phase === 'choice') game.choose(game.choice.options[0].id ?? game.choice.options[0]);
  assert.equal(game.phase,'shop');
  game.leaveShop();
  assert.deepEqual(game.battle.enemies.map(foe => foe.next),[0,1,2,3]);
  victory(game);
  game.takeReward();
  assert.equal(game.phase,'treasure');
  assert.equal(new Set(game.treasure).size,2);
  game.takeTreasure();
  assert.ok(game.relics.length >= 2);
  assert.equal(game.phase,'camp');
  game.camp(true);
  assert.equal(game.battle.enemies[0].maxHp,68);
  assert.equal(enemyIntent(game.battle.enemies[0]).block,6);
  victory(game);
  assert.equal(game.phase,'victory');
});

test('Spider Queen cycles Sap and can win the run', () => {
  const game = run();
  game.room = 7;
  game.advance();
  const queen = game.battle.enemies[0];
  for (let i = 0; i < 4; i++) game.endTurn();
  assert.equal(enemyIntent(queen).sap,1);
  game.endTurn();
  assert.equal(queen.strength,1);
  assert.equal(game.battle.strength,-1);
  assert.equal(game.battle.dexterity,-1);
  game.hp = 1;
  queen.next = 1;
  game.endTurn();
  assert.equal(game.phase,'defeat');
  assert.equal(game.hp,0);
});

const warriorKeys = Object.values(characters.warrior.pool).flat();

function warriorBattle(...specs) {
  const game = new Game(seededRandom('warrior-rules'),'warrior');
  game.deck = specs.map(([key, up]) => game.makeCard(key,up));
  game.room = 1;
  game.startBattle();
  const enemy = game.battle.enemies[0];
  enemy.hp = 100;
  enemy.maxHp = 100;
  return {game, battle:game.battle, enemy};
}

function cast(game, index, ...faces) {
  for (const [socket,die] of dice(game,...faces).entries()) {
    const hand = game.battle.hand[index];
    assert.equal(game.placeDie(die.id,index,countdownTarget(hand) ? 0 : socket),true,cards[hand.key].name);
  }
  assert.equal(game.play(index),true);
}

test('Warrior starters, draft, rewards, shops, events and transforms use their own pool', () => {
  const game = new Game(seededRandom('warrior-pool'),'warrior');
  assert.deepEqual(game.deck.map(card => card.key),[...Array(5).fill('strike'),...Array(5).fill('defend')]);
  assert.deepEqual(Object.values(game.pool).map(tier => tier.length),[17,16,7]);
  assert.equal(new Set(warriorKeys).size,40);
  const knightOffers = Object.values(characters.knight.pool).flat();
  assert.ok(knightOffers.every(key => !warriorKeys.includes(key)));
  const inPool = keys => assert.ok(keys.every(key => warriorKeys.includes(key)));
  inPool(game.draft);
  assert.deepEqual(game.draft.map(key => cards[key].rarity),[
    ...Array(7).fill('common'),...Array(3).fill('uncommon'),
  ]);
  for (const source of ['normal','elite','event','shop']) {
    inPool(game.reward(source));
    for (const forced of ['common','uncommon','rare']) inPool(game.reward(source,forced));
  }
  draft(game);
  assert.equal(game.deck.length,13);
  game.room = 3;
  game.advance();
  game.shop.options = ['transform','upgraded'];
  assert.equal(game.takeWare('transform'),true);
  assert.equal(game.choose(game.deck[0].id),true);
  inPool([game.deck[0].key]);
  assert.equal(game.takeWare('upgraded'),true);
  inPool(game.choice.options);
});

test('all kept Warrior cards and upgrades resolve a gameplay effect', () => {
  for (const key of warriorKeys) {
    for (const up of [false,true]) {
      const {game,battle,enemy} = warriorBattle([key,up]);
      const hand = battle.hand[0];
      battle.block = 3;
      enemy.poison = 2;
      game.hp = 20;
      if (key === 'polar-star' && !up) battle.turn = 2;
      battle.rodCharge.set(hand.id,4);
      const target = countdownTarget(hand);
      const faces = target ? Array(Math.ceil(target/6)).fill(6) :
        slotRules(hand).map(rule => [1,4,3,2,5,6].find(value => accepts(rule,value)));
      dice(game);
      const state = () => [
        game.hp, enemy.hp, enemy.poison, battle.block, battle.dice.length,
        battle.fury, battle.reduce, battle.survive, battle.rodCharge.get(hand.id),
      ];
      const before = state();
      cast(game,0,...faces);
      assert.notDeepEqual(state(),before,key+(up ? '+' : ''));
      assert.ok(battle.dice.every(die => die.value >= 1 && die.value <= 6),key);
    }
  }
  for (const key of ['battle-axe','crystal-sword','nail-bat','rusty-sword']) {
    assert.equal(cards[key].text,cards[key].upgraded);
    assert.deepEqual(cards[key].slots,cards[key].upgradedSlots);
  }
});

test('Exert keeps both the card and its slot out of circulation until the next turn', () => {
  const {game,battle} = warriorBattle(['quarterstaff'],['strike']);
  const exertIndex = battle.hand.findIndex(hand => hand?.key === 'quarterstaff');
  const strikeIndex = 1 - exertIndex;
  const exertId = battle.hand[exertIndex].id;
  cast(game,exertIndex,2);
  assert.equal(battle.dice.length,0);
  assert.deepEqual(battle.exerted.map(card => card.id),[exertId]);
  assert.equal(battle.hand[exertIndex],null);
  assert.equal(battle.waiting.has(exertIndex),true);
  cast(game,strikeIndex,1);
  assert.equal(battle.hand[strikeIndex].key,'strike');
  assert.equal(battle.hand[exertIndex],null);
  game.endTurn();
  assert.equal(battle.waiting.size,0);
  assert.equal(battle.exerted.length,0);
  assert.equal(battle.hand[exertIndex].id,exertId);
});

test('Reusable cards keep their slot, reset consumed countdowns and leave at end of turn', () => {
  const {game,battle,enemy} = warriorBattle(['pea-shooter'],['candle']);
  const gunIndex = battle.hand.findIndex(hand => hand?.key === 'pea-shooter');
  const candleIndex = 1 - gunIndex;
  const gun = battle.hand[gunIndex];
  const candle = battle.hand[candleIndex];
  cast(game,gunIndex,5);
  assert.equal(battle.hand[gunIndex],gun);
  assert.equal(game.remaining(gun),5);
  cast(game,gunIndex,6);
  assert.equal(enemy.hp,96);
  cast(game,candleIndex,4);
  assert.equal(battle.hand[candleIndex],candle);
  assert.deepEqual(battle.dice.map(die => die.value),[3]);
  assert.ok(game.placeDie(battle.dice[0].id,candleIndex,0));
  assert.ok(game.play(candleIndex));
  assert.deepEqual(battle.dice.map(die => die.value),[2]);
  assert.equal(battle.exerted.length,0);
  game.endTurn();
  assert.equal(gun.used,true);
  assert.notEqual(battle.hand[gunIndex],gun);
  assert.notEqual(battle.hand[candleIndex],candle);
  assert.equal(battle.hand.filter(Boolean).length,2);
});

test('Poison stacks, feeds other cards and skips the turn of a killed enemy', () => {
  const {game,battle,enemy} = warriorBattle(['claw'],['toxic-ooze',true],['blight',true],['detonator'],['fireworks']);
  const castKey = (key,...faces) => cast(game,battle.hand.findIndex(hand => hand?.key === key),...faces);
  castKey('claw',3);
  castKey('toxic-ooze',6);
  assert.equal(enemy.poison,4);
  castKey('blight',6,6,6);
  assert.equal(enemy.poison,8);
  castKey('detonator',2);
  assert.equal(enemy.hp,83);
  assert.equal(enemy.poison,8);
  Object.assign(enemy,{block:3, strength:2, weak:1, vulnerable:0});
  castKey('fireworks',2);
  assert.equal(enemy.hp,72);
  enemy.block = 20;
  game.endTurn();
  assert.equal(enemy.hp,64);
  assert.equal(enemy.poison,7);
  const playerHp = game.hp;
  enemy.hp = 7;
  enemy.block = 20;
  const enemyMove = enemy.next;
  game.endTurn();
  assert.equal(enemy.hp,0);
  assert.equal(enemy.poison,6);
  assert.equal(enemy.next,enemyMove);
  assert.equal(game.hp,playerHp);
  assert.equal(game.phase,'reward');
});

test('Fury repeats effects while spending dice, Block and stored charge once', () => {
  const {game,battle,enemy} = warriorBattle(['chocolate-cookie'],['battering-ram'],['lightning-rod',true],['quarterstaff']);
  const find = key => battle.hand.findIndex(hand => hand?.key === key);
  cast(game,find('chocolate-cookie'),6,6);
  assert.equal(battle.fury,1);
  battle.block = 5;
  cast(game,find('battering-ram'),2,2);
  assert.equal(enemy.hp,80);
  assert.equal(battle.block,0);
  assert.equal(battle.fury,0);
  const rodIndex = find('lightning-rod');
  const rodId = battle.hand[rodIndex].id;
  game.damagePlayer(7);
  assert.equal(battle.rodCharge.get(rodId),7);
  battle.fury = 1;
  cast(game,rodIndex,2);
  assert.equal(enemy.hp,66);
  assert.equal(battle.rodCharge.get(rodId),undefined);
  battle.fury = 1;
  const staffIndex = find('quarterstaff');
  const [die] = dice(game,4);
  game.placeDie(die.id,staffIndex,0);
  assert.ok(game.play(staffIndex));
  assert.deepEqual(battle.dice.map(die => die.value),[4,4]);
  assert.equal(battle.dice[0],die);
  assert.notEqual(battle.dice[1].id,die.id);
  assert.equal(battle.waiting.size,1);
});

test('Reduce, Last Stand and Nail Bat apply at the proper point in the turn', () => {
  const {game,battle} = warriorBattle(['boxing-gloves',true],['last-stand',true],['nail-bat']);
  assert.equal(game.hp,46);
  cast(game,battle.hand.findIndex(hand => hand?.key === 'boxing-gloves'),1);
  game.endTurn();
  assert.equal(game.hp,42);
  assert.equal(battle.reduce,0);
  cast(game,battle.hand.findIndex(hand => hand?.key === 'last-stand'),6,3);
  assert.equal(battle.survive,true);
  game.damagePlayer(100,{piercing:true});
  assert.equal(game.hp,1);
  assert.equal(battle.survive,false);
});

test('Polar Star respects turn parity and Sine Wave handles both ends of the die range', () => {
  const {game,battle} = warriorBattle(['polar-star'],['polar-star',true],['sine-wave'],['sine-wave',true]);
  const find = (key, up) => battle.hand.findIndex(hand => hand?.key === key && hand.up === up);
  const [die] = dice(game,4);
  assert.equal(game.canPlace(die.id,find('polar-star',false),0),false);
  assert.equal(game.canPlace(die.id,find('polar-star',true),0),true);
  game.endTurn();
  const [next] = dice(game,4);
  assert.equal(game.canPlace(next.id,find('polar-star',false),0),true);
  assert.equal(game.canPlace(next.id,find('polar-star',true),0),false);
  cast(game,find('sine-wave',false),1,1);
  assert.deepEqual(battle.dice.map(die => die.value),[2]);
  cast(game,find('sine-wave',true),6,6);
  assert.deepEqual(battle.dice.map(die => die.value),[6,1,6,1]);
});
