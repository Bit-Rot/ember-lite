import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {enemyProfiles} from '../enemy-profiles.mjs';
import {enemyIntentKinds} from '../enemy-rules.mjs';
import {encounters,foes} from '../encounters.mjs';
import {Game,enemyIntent,seededRandom,slotRules} from '../game.mjs';
import {statuses} from '../statuses.mjs';

function start(key,seed = key) {
  const game = new Game(seededRandom(seed));
  game.hp = 200;
  game.startBattle(key);
  return game;
}

function setMove(enemy,id) {
  const move = foes[enemy.key].moves.findIndex(move => move.id === id);
  assert.notEqual(move,-1,id);
  enemy.next = move;
}

test('enemy intent groups buffs, debuffs and statuses and preserves mixed moves', () => {
  const mud = foes['mud-skipper'].moves.find(move => move.id === 'SPIKEN');
  assert.deepEqual(enemyIntentKinds(mud),new Set(['buff','dice-status']));
  const sputter = {block:4,strength:2,weak:1,sap:1,status:{id:'stunned',count:3},
    effects:[['allyBlock',3],['thorns',2],['vulnerable',2],['taint',2]]};
  assert.deepEqual(enemyIntentKinds(sputter),new Set(['block','buff','debuff','card-status']));
  assert.deepEqual(enemyIntentKinds({effects:[['dampen'],['clearSoar']]}),new Set(['card-status']));
  assert.deepEqual(enemyIntentKinds({effects:[['intensify',0]]}),new Set(['buff']));
  assert.deepEqual(enemyIntentKinds({effects:[['intensify',1]]}),new Set(['buff','card-status']));
});

test('every foe has an audit row and every campaign profile links valid moves and reinforcements', () => {
  const report = readFileSync(new URL('../docs/enemy-mechanics-audit.md',import.meta.url),'utf8');
  const exceptions = ['judgment-kiln','practice-kiln','queen','serpent','trial-kiln','unlit-curator'];
  assert.deepEqual(Object.keys(foes).filter(key => !enemyProfiles[key]).sort(),exceptions);
  for (const [key,foe] of Object.entries(foes)) {
    assert.ok(report.includes('| **' + foe.name + '** |'),key);
    if (!foe.source) continue;
    const branches = foe.branches ?? {};
    const choices = new Set([...foe.moves.map(move => move.id),...Object.keys(branches)]);
    assert.equal(new Set(foe.moves.map(move => move.id)).size,foe.moves.length,key);
    for (const opener of [foe.open].flat()) assert.ok(choices.has(opener),key);
    for (const branch of Object.values(branches)) {
      const targets = Array.isArray(branch) ? branch.map(([id]) => id) : [branch.then,branch.else];
      for (const id of targets) assert.ok(choices.has(id),key + '/' + id);
    }
    for (const move of foe.moves) {
      assert.ok(!move.next || choices.has(move.next),key + '/' + move.id);
      assert.ok(!move.status || statuses[move.status.id],key);
      for (const summoned of [...move.summon ?? [],...move.transform ? [move.transform] : []]) {
        assert.ok(foes[summoned],key);
      }
    }
  }
});

test('seeded move selection preserves the source opener and repeat limit', () => {
  function sequence() {
    const game = start('sludge');
    const [enemy] = game.battle.enemies;
    const moves = [];
    for (let i = 0; i < 12; i++) {
      moves.push(enemyIntent(enemy).id);
      game.endTurn();
    }
    return moves;
  }
  const moves = sequence();
  assert.equal(moves[0],'OIL_SPRAY');
  assert.deepEqual(moves,sequence());
  assert.equal(new Set(moves).size,3);
  assert.ok(moves.every((move,i) => i === 0 || move !== moves[i-1]));
});

test('enemy health and attack tuning applies to both intent and damage dealt', () => {
  const game = start('spider-queen');
  const [queen] = game.battle.enemies;
  assert.equal(queen.hp,88);
  assert.equal(queen.maxHp,88);
  game.endTurn();
  assert.equal(enemyIntent(queen,game.battle).damage,14);
  let hp = game.hp;
  game.endTurn();
  assert.equal(hp - game.hp,14);
  const multiHit = enemyIntent(queen,game.battle);
  assert.equal(multiHit.damage,5);
  assert.equal(multiHit.times,2);
  hp = game.hp;
  game.endTurn();
  assert.equal(hp - game.hp,10);
});

test('Artifact spends a charge per blocked debuff and Frail reduces only card Block', () => {
  const game = start('masonry-golem');
  const {battle} = game;
  const [golem] = battle.enemies;
  assert.equal(golem.powers.artifact,1);
  game.debuffEnemy(golem,'poison',3);
  assert.equal(golem.poison,0);
  game.debuffEnemy(golem,'poison',2);
  assert.equal(golem.poison,2);
  battle.afflictions.frail = 1;
  game.block(8);
  assert.equal(battle.block,6);
});

test('Dampen changes the card actually used in combat and restores it after the Marshal dies', () => {
  const game = new Game(seededRandom('dampen'));
  game.deck = [game.makeCard('splitter',true),...game.deck];
  game.deck = game.deck.slice(0,6);
  game.startBattle('three-marshals');
  const {battle} = game;
  const mage = battle.enemies.find(enemy => enemy.key === 'violet-marshal');
  const card = battle.hand.find(hand => hand.key === 'splitter');
  setMove(mage,'DAMPEN');
  game.enemyTurn(mage);
  assert.equal(card.dampened,true);
  assert.equal(game.deck.find(entry => entry.id === card.id).up,true);
  game.loseEnemyHp(mage,mage.hp);
  assert.equal(card.dampened,false);
  assert.deepEqual(slotRules(card),['2+']);
});

test('the Chain reconnects while another segment lives and the Giant’s death blast takes an extra turn', () => {
  const chain = start('walking-chain');
  const [segment] = chain.battle.enemies;
  chain.loseEnemyHp(segment,segment.hp);
  assert.equal(segment.revive,2);
  assert.equal(chain.targetEnemy(segment.id),false);
  chain.endTurn();
  assert.equal(segment.hp,0);
  chain.endTurn();
  assert.equal(segment.hp,10);

  const giant = start('spillway-giant');
  const [foe] = giant.battle.enemies;
  giant.endTurn();
  assert.ok(foe.powers.steam > 0);
  giant.loseEnemyHp(foe,foe.hp);
  assert.equal(giant.clearBattleIfDone(),false);
  const hp = giant.hp;
  giant.endTurn();
  assert.equal(giant.hp,hp);
  giant.endTurn();
  assert.ok(giant.hp < hp);
  assert.equal(giant.phase,'reward');
});

test('the Magpie steals a card, drops it on defeat, and retains it on escape', () => {
  for (const escape of [false,true]) {
    const game = start('cinder-magpie');
    const {battle} = game;
    const [magpie] = battle.enemies;
    assert.ok(encounters['cinder-magpie']);
    game.endTurn();
    const stolen = magpie.stolenCard.id;
    assert.ok(!battle.draw.some(card => card.id === stolen));
    if (escape) {
      setMove(magpie,'ESCAPE');
      game.endTurn();
      assert.equal(game.phase,'map');
      assert.ok(!game.deck.some(card => card.id === stolen));
    } else {
      game.loseEnemyHp(magpie,magpie.hp);
      assert.ok(battle.discard.some(card => card.id === stolen));
      assert.ok(game.deck.some(card => card.id === stolen));
    }
  }
});

test('the Crucible revives before it attacks and adds a hit to each intermediate claw move', () => {
  const game = start('broken-crucible');
  const [enemy] = game.battle.enemies;
  game.loseEnemyHp(enemy,enemy.hp);
  assert.equal(enemy.hp,0);
  assert.equal(enemyIntent(enemy).wait,'Reviving');
  assert.equal(game.clearBattleIfDone(),false);
  game.endTurn();
  assert.equal(enemy.key,'tempered-crucible');
  assert.equal(enemy.powers.woundOnHit,1);
  assert.equal(enemyIntent(enemy).times,3);
  game.endTurn();
  assert.equal(enemyIntent(enemy).times,4);
  game.loseEnemyHp(enemy,enemy.hp);
  game.endTurn();
  assert.equal(enemy.key,'shattered-crucible');
  assert.equal(enemy.powers.woundOnHit,undefined);
  assert.equal(enemy.powers.nemesis,1);
  assert.equal(enemyIntent(enemy).id,'PHASE3_LACERATE');
});
