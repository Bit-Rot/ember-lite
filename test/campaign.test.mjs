import assert from 'node:assert/strict';
import test from 'node:test';
import {BOSS_TURNS,CENTER,createCampaign,explorationDistance,frontier,visibleTile} from '../campaign-map.mjs';
import {cards,characters,events} from '../content.mjs';
import {eldritchEncounters,eldritchFoes} from '../eldritch-catalogue.mjs';
import {encounterPools,encounters} from '../encounters.mjs';
import {Game,enemyIntent,seededRandom} from '../game.mjs';
import {ordinaryRelics,relics} from '../relics.mjs';
import {cardRarityWeights, fightXp, xpToNextLevel} from '../progression.mjs';

const run = (seed = 'campaign',character = 'knight') => new Game(seededRandom(seed),character);
function accessible(game) {
  const reachable = frontier(game.map);
  return game.map.tiles.filter(tile => reachable.has(tile.id));
}

function finishFight(game) {
  for (const foe of game.battle.enemies) foe.hp = 0;
  assert.ok(game.clearBattleIfDone());
}

function leaveSpoils(game) {
  while (game.openLevelUpReward()) assert.ok(game.takeLevelUpCard(game.levelUpReward.options[0]));
  assert.ok(game.leaveRewards());
}

function finishRoom(game) {
  if (game.phase === 'battle') finishFight(game);
  if (game.phase === 'event') game.takeEvent(game.event.options.find(option => game.canEvent(option[2]))[2]);
  if (game.phase === 'choice') game.choose(game.choice.options[0]?.id ?? game.choice.options[0]);
  if (game.phase === 'battle') finishFight(game);
  if (game.phase === 'reward') leaveSpoils(game);
  if (game.phase === 'shop') game.leaveShop();
  if (game.phase === 'treasure') game.takeTreasure();
  if (game.phase === 'camp') game.camp(true);
  assert.ok(['map','victory'].includes(game.phase));
}

test('Reedmark board is reproducible, connected, and reveals only the expected tiles', () => {
  assert.deepEqual(createCampaign(914),createCampaign(914));
  assert.notDeepEqual(createCampaign(914).tiles,createCampaign(913).tiles);
  for (let seed = 0; seed < 50; seed++) {
    const map = createCampaign(seed);
    const counts = {};
    for (const tile of map.tiles) (counts[tile.kind] ??= []).push(tile);
    assert.deepEqual(Object.fromEntries(Object.entries(counts).map(([key,tiles]) => [key,tiles.length])),
      {center:1,normal:64,event:28,elite:12,camp:10,shop:6,mountain:6});
    assert.equal(explorationDistance(map).size,121);
    const reachable = frontier(map);
    assert.equal(reachable.size,6);
    const openingEvents = counts.event.filter(tile => reachable.has(tile.id)).length;
    assert.ok(openingEvents === 1 || openingEvents === 2);
    for (const tile of map.tiles) {
      const expected = tile.id === CENTER ? 'cleared' : reachable.has(tile.id) ||
        ['elite','camp','shop','mountain'].includes(tile.kind) ? tile.kind : 'unknown';
      assert.equal(visibleTile(tile,reachable),expected);
      if (tile.kind === 'mountain') assert.ok(!reachable.has(tile.id));
    }
  }
});

test('one board spans three waves and three boss turns, with four easy fights per act', () => {
  const game = run();
  const board = game.map;
  const routeRng = seededRandom('route');
  const bosses = [];
  const waves = [];
  const normals = [[],[],[]];
  while (game.phase !== 'victory') {
    assert.equal(game.map,board);
    assert.equal(game.explore(CENTER),false);
    assert.equal(game.explore(board.tiles.find(tile => tile.kind === 'mountain').id),false);
    if (game.bossReady) {
      const position = board.last;
      assert.equal(game.explore(accessible(game)[0].id),false);
      assert.ok(game.startBoss());
      bosses.push(board.turn);
      assert.equal(board.last,position);
      assert.ok(board.tiles.every(tile => tile.chest === undefined));
      assert.equal(game.openingDice,3);
      game.hp = 3;
      finishFight(game);
      if (board.turn < 48) {
        assert.equal(game.hp,game.maxHp);
        assert.equal(game.openingDice,3);
        assert.equal(game.rewardRelic,undefined);
        assert.equal(game.takeRewardRelic(),false);
        assert.equal(game.rewardCards.length,3);
        assert.ok(game.rewardCards.every(key => cards[key].rarity === 'rare'));
      }
      finishRoom(game);
      continue;
    }
    assert.equal(game.startBoss(),false);
    if ([4,20,36].includes(board.turn)) {
      const distance = explorationDistance(board);
      const chests = board.tiles.filter(tile => tile.chest !== undefined);
      assert.ok(chests.length > 0 && chests.length <= 3);
      for (const tile of chests) {
        assert.equal(tile.chest,waves.length);
        assert.ok(['normal','event'].includes(tile.kind));
        assert.ok(distance.get(tile.id) >= 3 && distance.get(tile.id) <= 5);
        assert.equal(visibleTile(tile,frontier(board)),'treasure');
      }
      waves.push(board.turn+1);
    }
    const tiles = accessible(game);
    const normal = tiles.filter(tile => tile.kind === 'normal' && tile.chest === undefined);
    const options = normal.length ? normal : tiles;
    const tile = options[Math.floor(routeRng()*options.length)];
    assert.ok(game.explore(tile.id));
    if (game.phase === 'battle' && game.battle.kind === 'normal') normals[game.act-1].push(encounters[game.battle.encounter].tier);
    assert.equal(game.explore(tile.id),false);
    finishRoom(game);
  }
  assert.deepEqual(bosses,BOSS_TURNS);
  assert.deepEqual(waves,[5,21,37]);
  assert.deepEqual(board.tiles.filter(tile => tile.visited).length,46);
  for (const tiers of normals) {
    assert.ok(tiers.length >= 5);
    assert.deepEqual(tiers.slice(0,4),Array(4).fill('easy'));
    assert.ok(tiers.slice(4).every(tier => tier === 'hard'));
  }
});

test('elite and event fights leave the normal count untouched and all bags are independent', () => {
  const first = run('independent');
  const second = run('independent');
  const act = first.encounterStreams[0];
  first.bagDraw(act.elite);
  first.bagDraw(act.hard);
  first.bagDraw(act.boss);
  first.bagDraw(first.eventStream);
  assert.equal(first.bagDraw(act.easy),second.bagDraw(second.encounterStreams[0].easy));
  for (const encounter of ['serpent-ring','foundry-duel']) {
    const before = [...first.normalFights];
    assert.ok(first.startBattle(encounter));
    finishFight(first);
    leaveSpoils(first);
    assert.deepEqual(first.normalFights,before);
  }
});

test('gold, level-up cards, relics and exhausted treasure resolve once', () => {
  const game = run();
  assert.equal(game.gold,99);
  game.addRelic('bounty');
  game.startBattle('sludge');
  finishFight(game);
  assert.ok(game.rewardGold >= 15 && game.rewardGold <= 25);
  assert.equal(game.rewardCards.length,0);
  assert.equal(game.rewardRelic,undefined);
  assert.equal(game.gold,99);
  assert.equal(game.takeRewardRelic(),false);
  assert.equal(game.takeReward('invalid'),false);
  assert.equal(game.leaveRewards(),false);
  assert.ok(game.openLevelUpReward());
  assert.equal(new Set(game.levelUpReward.options).size,3);
  const [key,other] = game.levelUpReward.options;
  assert.ok(game.takeLevelUpCard(key));
  assert.deepEqual(game.deck.at(-1),{id:game.id,key,up:false});
  assert.equal(game.takeLevelUpCard(other),false);
  assert.equal(game.phase,'reward');
  assert.ok(game.takeRewardGold());
  assert.equal(game.takeRewardGold(),false);
  const gold = 99 + game.rewardGold;
  assert.equal(game.gold,gold);
  leaveSpoils(game);

  game.startBattle('serpent-ring');
  game.dropRelic = () => 'windfall';
  finishFight(game);
  assert.ok(game.rewardGold >= 30 && game.rewardGold <= 40);
  assert.equal(game.gold,gold);
  assert.equal(game.has('windfall'),false);
  assert.ok(game.takeRewardRelic());
  assert.equal(game.takeRewardRelic(),false);
  assert.equal(game.gold,gold+150);
  assert.equal(game.relics.length,2);
  leaveSpoils(game);
  assert.equal(game.takeRewardGold(),false);
  assert.equal(game.gold,gold+150);
  delete game.dropRelic;

  for (const relic of ordinaryRelics) game.addRelic(relic);
  game.startBattle('serpent-ring');
  finishFight(game);
  assert.equal(game.rewardRelic,undefined);
  leaveSpoils(game);
  const tile = accessible(game).find(tile => tile.kind === 'normal' || tile.kind === 'event');
  tile.chest = 0;
  assert.ok(game.explore(tile.id));
  assert.equal(game.phase,'treasure');
  assert.equal(game.treasure,undefined);
  assert.ok(game.takeTreasure());
  assert.equal(game.takeTreasure(),false);
});

test('combat XP increases by act, rounds up with Growth, and is awarded once', () => {
  assert.equal(Array.from({length:19},(_,i) => xpToNextLevel(i+1)).reduce((sum,xp) => sum + xp,0),2079);
  for (const [act,expected] of [[1,[40,65,105]],[2,[60,90,155]],[3,[80,115,0]]]) {
    assert.deepEqual(['normal','elite','boss'].map(kind => fightXp(act,kind)),expected);
    assert.equal(fightXp(act,'event'),expected[0]);
  }
  assert.equal(fightXp(2,'elite',10),99);

  const game = new Game(seededRandom('growth'),'knight',{growth:1});
  game.startBattle('sludge');
  finishFight(game);
  assert.equal(game.rewardXp,41);
  assert.equal(game.level,3);
  assert.equal(game.xp,21);
  assert.deepEqual(game.levelUpRewards.map(reward => reward.level),[2,3]);
  finishFight(game);
  assert.equal(game.xp,21);
  assert.equal(game.levelUpRewards.length,2);
  leaveSpoils(game);

  game.map.turn = BOSS_TURNS.at(-1) - 1;
  assert.ok(game.startBoss());
  finishFight(game);
  assert.equal(game.phase,'victory');
  assert.equal(game.rewardXp,0);
  assert.equal(game.xp,21);
  assert.equal(game.levelUpRewards.length,0);
});

test('defeat and full enemy escape grant no XP or level rewards', () => {
  for (const result of ['defeat','map']) {
    const game = run();
    game.startBattle('sludge');
    if (result === 'defeat') game.hp = 0;
    else game.battle.enemies.forEach(enemy => { enemy.escaped = true; });
    finishFight(game);
    assert.equal(game.phase,result);
    assert.equal(game.xp,0);
    assert.equal(game.level,1);
    assert.equal(game.levelUpRewards.length,0);
  }
});

test('level-up charges are run-scoped, and Skip can earn another level', () => {
  const game = new Game(seededRandom('charges'),'warrior',{growth:20,skips:1,bans:1,rerolls:1});
  game.map.turn = 16;
  game.startBattle('serpent-ring');
  finishFight(game);
  assert.ok(game.openLevelUpReward());
  const offer = game.levelUpReward.options;
  assert.ok(game.openLevelUpReward());
  assert.equal(game.levelUpReward.options,offer);
  assert.ok(game.rerollLevelUp());
  assert.equal(game.stats.rerolls,0);
  assert.equal(game.rerollLevelUp(),false);
  assert.ok(game.levelUpReward.options.every(key => !offer.includes(key)));
  const banned = game.levelUpReward.options[0];
  const deckSize = game.deck.length;
  assert.ok(game.banishLevelUpCard(banned));
  assert.equal(game.stats.bans,0);
  assert.equal(game.deck.length,deckSize);
  assert.equal(game.xp,33);
  assert.equal(game.level,4);
  assert.ok(game.openLevelUpReward());
  assert.ok(!game.levelUpReward.options.includes(banned));
  assert.equal(game.banishLevelUpCard(game.levelUpReward.options[0]),false);
  assert.equal(game.skipXp,7);
  assert.ok(game.skipLevelUp());
  assert.equal(game.stats.skips,0);
  assert.equal(game.level,5);
  assert.equal(game.xp,4);
  assert.equal(game.deck.length,deckSize);
  assert.deepEqual(game.levelUpRewards.map(reward => reward.level),[4,5]);
  while (game.openLevelUpReward()) {
    const {options} = game.levelUpReward;
    assert.equal(game.skipLevelUp(),false);
    assert.ok(options.every(key => key !== banned && Object.values(game.pool).flat().includes(key)));
    assert.ok(game.takeLevelUpCard(options[0]));
  }
  assert.ok(game.leaveRewards());
  assert.equal(game.bannedCards.has(banned),true);
  assert.equal(run().bannedCards.size,0);
});

test('bans leave at least one pick and Luck shifts both rarer card weights', () => {
  const game = new Game(seededRandom('last-card'),'knight',{bans:2,rerolls:1});
  const pool = Object.values(game.pool).flat();
  for (const key of pool.slice(1)) game.bannedCards.add(key);
  game.startBattle('sludge');
  finishFight(game);
  assert.ok(game.openLevelUpReward());
  assert.deepEqual(game.levelUpReward.options,[pool[0]]);
  assert.ok(game.rerollLevelUp());
  assert.deepEqual(game.levelUpReward.options,[pool[0]]);
  assert.equal(game.banishLevelUpCard(pool[0]),false);
  assert.equal(game.stats.bans,2);
  leaveSpoils(game);

  assert.deepEqual(cardRarityWeights(3,37,-5,0),{rare:0,uncommon:35,common:65});
  const share = (weights,tier) => weights[tier] / Object.values(weights).reduce((sum,x) => sum+x,0);
  const base = cardRarityWeights(10,40,0,0);
  const lucky = cardRarityWeights(10,40,0,100);
  for (const tier of ['uncommon','rare']) assert.ok(share(lucky,tier) > share(base,tier));
  assert.ok(share(lucky,'common') < share(base,'common'));

  for (const [luck,expected] of [[0,'uncommon'],[100,'rare']]) {
    const player = new Game(seededRandom('luck'),'knight',{luck});
    player.rareOffset = 0;
    player.draftRng = () => .04;
    player.startBattle('sludge');
    finishFight(player);
    assert.ok(player.openLevelUpReward());
    assert.equal(cards[player.levelUpReward.options[0]].rarity,expected);
  }
});

test('a neutral frontier route reaches the final boss at median level 20', () => {
  const beforeFinal = BOSS_TURNS.at(-1) - 1;
  const levels = Array.from({length:128},(_,seed) => {
    const game = run('pacing-' + seed);
    const route = seededRandom('route-' + seed);
    while (game.map.turn < beforeFinal) {
      if (game.bossReady) assert.ok(game.startBoss());
      else {
        const tiles = accessible(game);
        assert.ok(game.explore(tiles[Math.floor(route() * tiles.length)].id));
      }
      // Measure required map combat; optional event fights add XP to this baseline.
      if (game.phase === 'event') game.advance();
      if (game.phase === 'battle') finishFight(game);
      if (game.phase === 'reward') leaveSpoils(game);
      if (game.phase === 'shop') game.leaveShop();
      if (game.phase === 'camp') game.camp(true);
      if (game.phase === 'treasure') game.takeTreasure();
    }
    assert.ok(game.bossReady);
    return game.level;
  }).sort((a,b) => a-b);
  assert.equal(levels[levels.length / 2],20);
});

test('treasure uses Reedmark thresholds and falls back when a rarity is exhausted', () => {
  for (const [wave,threshold] of [80,70,60].entries()) {
    const game = run();
    for (const [roll,rarity] of [[(threshold-.1)/100,'common'],[threshold/100,'uncommon'],[.999,'uncommon']]) {
      game.lootRng = () => roll;
      assert.equal(relics[game.dropRelic('treasure',wave)].rarity,rarity);
    }
  }
  const game = run();
  for (const key of ordinaryRelics.filter(key => relics[key].rarity !== 'rare')) game.addRelic(key);
  assert.equal(relics[game.dropRelic('treasure',0)].rarity,'rare');
});

test('shops stock character cards at price bounds and commit gold, removal and relic pickup once', () => {
  for (const character of Object.keys(characters)) {
    const game = run('shop',character);
    game.phase = 'shop';
    game.stockShop();
    const stock = game.shop.options;
    assert.equal(new Set(stock.map(item => item.key)).size,8);
    const cardStock = stock.filter(item => item.kind === 'card');
    assert.equal(cardStock.length,5);
    assert.equal(cardStock.filter(item => item.sale).length,1);
    assert.deepEqual(cardStock.slice(0,4).map(item => cards[item.key].type),['attack','attack','skill','skill']);
    assert.equal(cards[cardStock[4].key].type === 'power',character === 'knight');
    for (const item of stock) {
      const data = item.kind === 'card' ? cards : relics;
      const index = ['common','uncommon','rare'].indexOf(data[item.key].rarity);
      const variance = item.kind === 'card' ? .05 : .15;
      const base = (item.kind === 'card' ? [50,75,150] : [175,225,275])[index];
      const low = Math.round(base*(1-variance));
      const high = Math.round(base*(1+variance));
      assert.ok(item.price >= (item.sale ? Math.round(low/2) : low));
      assert.ok(item.price <= (item.sale ? Math.round(high/2) : high));
    }
    const offer = cardStock.find(item => item.sale);
    game.gold = offer.price-1;
    assert.equal(game.takeWare(offer.key),false);
    assert.equal(offer.sold,undefined);
    game.gold = offer.price;
    assert.ok(game.takeWare(offer.key));
    assert.equal(game.deck.at(-1).key,offer.key);
    assert.equal(game.gold,0);
    assert.equal(game.takeWare(offer.key),false);
    assert.equal(game.takeWare('remove'),false);
    game.gold = 100;
    const before = game.deck.length;
    assert.ok(game.takeWare('remove'));
    assert.ok(game.cancelChoice());
    assert.equal(game.gold,100);
    assert.equal(game.deck.length,before);
    assert.ok(game.takeWare('remove'));
    game.gold = 74;
    assert.equal(game.choose(game.deck[0].id),false);
    game.gold = 100;
    assert.ok(game.choose(game.deck[0].id));
    assert.equal(game.deck.length,before-1);
    assert.equal(game.gold,25);
    assert.equal(game.removalPrice,100);
    assert.equal(game.takeWare('remove'),false);
    assert.equal(game.choose(game.deck[0].id),false);

    game.relics = ordinaryRelics.filter(key => key !== 'windfall');
    game.stockShop();
    assert.deepEqual(game.shop.options.filter(item => item.kind === 'relic').map(item => item.key),['windfall']);
    const coin = game.shop.options.at(-1);
    game.gold = coin.price;
    assert.ok(game.takeWare(coin.key));
    assert.equal(game.gold,150);
    assert.equal(game.takeWare(coin.key),false);
    game.stockShop();
    assert.equal(game.shop.options.length,5);
    assert.ok(game.takeWare('remove'));
  }
});

test('all 90 Eldritch encounters are present in independent seeded bags or offered by an event, and all hostile units resolve', () => {
  const game = run('coverage');
  const reachable = new Set();
  for (const [index,tiers] of encounterPools.entries()) {
    assert.deepEqual(Object.fromEntries(Object.entries(tiers).map(([tier,keys]) => [tier,keys.length])),
      {easy:6,hard:14,elite:5,boss:3});
    for (const [tier,keys] of Object.entries(tiers)) {
      assert.ok(keys.every(key => eldritchEncounters[key]?.act === index + 1 && eldritchEncounters[key].tier === tier));
      const stream = game.encounterStreams[index][tier];
      const drawn = new Set(keys.map(() => game.bagDraw(stream)));
      assert.deepEqual(drawn,new Set(keys));
      for (const key of drawn) reachable.add(key);
    }
  }
  const eventEncounters = new Map(events.flatMap(event => event.options.filter(option => option[2].startsWith('fight:'))
    .map(option => [option[2].slice(6),event])));
  assert.equal(eventEncounters.size,6);
  for (const [key,event] of eventEncounters) assert.equal(event.act,eldritchEncounters[key]?.act,key);
  assert.deepEqual(new Set([...reachable,...eventEncounters.keys()]),new Set(Object.keys(eldritchEncounters)));
  assert.equal(Object.keys(eldritchEncounters).length,90);
  assert.equal(Object.keys(eldritchFoes).length,115);
  const observed = new Set();
  for (const key of Object.keys(eldritchEncounters)) {
    game.maxHp = game.hp = 10000;
    game.relics = [];
    const event = eventEncounters.get(key);
    if (event) {
      game.phase = 'event';
      game.event = event;
      assert.ok(game.takeEvent('fight:' + key));
    } else {
      assert.ok(game.startBattle(key));
    }
    const battle = game.battle;
    battle.enemies.forEach(enemy => observed.add(enemy.key));
    for (let turn = 0; turn < 6 && game.phase === 'battle'; turn++) {
      for (const enemy of battle.enemies) if (enemy.hp > 0) assert.ok(enemyIntent(enemy,battle).label || enemy.form,enemy.key);
      assert.ok(game.endTurn(),key);
      battle.enemies.forEach(enemy => observed.add(enemy.key));
    }
    if (game.phase !== 'battle') {
      assert.equal(game.phase,'map',key);
      continue;
    }
    for (const enemy of battle.enemies) {
      while (enemy.hp > 0 && eldritchFoes[enemy.key].phase) {
        game.loseEnemyHp(enemy,enemy.hp);
        if (enemy.form) game.enemyTurn(enemy);
        assert.ok(enemy.hp > 0);
        observed.add(enemy.key);
      }
    }
    finishFight(game);
    assert.equal(game.phase,'reward');
    leaveSpoils(game);
  }
  assert.deepEqual(observed,new Set(Object.keys(eldritchFoes)));
});
