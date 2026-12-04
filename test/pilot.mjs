import {cards} from '../content.mjs';
import {explorationDistance, frontier} from '../campaign-map.mjs';
import {Game, canUpgrade, countdownCost, enemyIntent, seededRandom, slotRules, stackableFace} from '../game.mjs';

const priorities = {
  whirlwind:13,jab:17,uppercut:14,hammer:12,balanced:12,quick:11,sand:10,
  splitter:7,dash:6,increment:5,lucky:5,rapid:5,boulder:4,immolate:4,
  angry:17,calculus:8,shields:8,impervious:8,reset:2,
  broadsword:21,'battle-axe':19,slingshot:9,'lightning-rod':17,scissors:18,
  'battering-ram':16,'half-moon-charm':12,'midnight-charm':20,'crystal-sword':19,
  'rusty-sword':14,'copper-shield':14,'thick-skin':13,'juggling-ball':16,
  'anvil-drop':14, 'flint-wheel':15, 'furnace-guard':13,
  'loaded-forge':16, 'ratchet-guard':15, 'siege-engine':13, 'iron-charge':15,
  'guarded-cut':15, watchtower:15, 'echo-gear':13, spillover:13, shieldbreaker:15,
  brace:15, 'layered-plate':19, quarterstaff:15,'iron-shield':9,claw:16,'toxic-ooze':17,'nail-bat':0,
};

function preferred(keys) {
  return [...keys].sort((a,b) => (priorities[b] ?? 3) - (priorities[a] ?? 3))[0];
}

const estimate = die => die.statuses.includes('blind') ? 3 : die.value;

function plansFor(game, card, index) {
  if (!card || !game.canUse(card) || card.statuses.includes('stunned')) return [];
  const {battle} = game;
  const dice = battle.dice.slice(0,8);
  const rules = slotRules(card);
  if (game.freeCast(card)) return [{index,card,slots:[]}];
  if (rules.some(countdownCost)) {
    const remaining = rules.map((_,slot) => game.remaining(card,slot));
    const available = [...dice].sort((a,b) => estimate(b) - estimate(a));
    const slots = [];
    for (const [slot,cost] of remaining.entries()) {
      let left = cost;
      while (left > 0 && available.length) {
        const die = available.shift();
        slots.push([die,slot]);
        left -= game.chargeOf(die) - die.value + estimate(die);
      }
      remaining[slot] = Math.max(0,left);
    }
    const part = {index,card,slots,partial:remaining.some(Boolean)};
    if (game.ready(card) && game.castBlockCost(card)) {
      return [...(slots.length ? [part] : []),{index,card,slots:[],blockCost:game.castBlockCost(card)}];
    }
    return slots.length || !part.partial ? [part] : [];
  }
  if (rules.some(stackableFace)) {
    const slots = dice.filter(die => !die.statuses.includes('blind') && game.canPlace(die.id,index,0))
      .map(die => [die,0]);
    return slots.length || game.ready(card) ? [{index,card,slots}] : [];
  }
  const result = [];
  function search(slot, assigned) {
    if (slot === rules.length) { result.push({index,card,slots:assigned}); return; }
    if (card.sockets[slot].length) {
      search(slot + 1,assigned);
      return;
    }
    for (const die of dice) {
      if (assigned.some(([used]) => used === die) || !game.canPlace(die.id,index,slot)) continue;
      if (rules[slot] === '**' && !die.statuses.includes('blind') && assigned.some(([other]) =>
        !other.statuses.includes('blind') && other.value !== die.value)) continue;
      search(slot + 1,[...assigned,[die,slot]]);
    }
  }
  search(0,[]);
  if (!result.length && rules.length > 1) {
    for (const [slot] of rules.entries()) {
      const die = dice.find(die => !die.statuses.includes('blind') && game.canPlace(die.id,index,slot));
      if (die) result.push({index,card,slots:[[die,slot]],partial:true});
    }
  }
  return result;
}

function rate(game, plan) {
  const {battle} = game;
  const {card,slots,partial,blockCost = 0} = plan;
  const committed = card.sockets[0]?.[0];
  const face = committed?.value ?? (slots.length ? estimate(slots[0][0]) : 0);
  const blind = slots.filter(([die,slot]) => die.statuses.includes('blind') && !['*'].includes(slotRules(card)[slot])).length;
  const burn = slots.filter(([die]) => die.statuses.includes('dieBurn')).length;
  const up = Number(card.up && !card.dampened);
  const enemies = battle.enemies.filter(foe => foe.hp > 0);
  const target = enemies.find(foe => foe.id === battle.target);
  const incoming = enemies.reduce((sum,foe) => {
    const move = enemyIntent(foe,battle);
    return sum + (move.damage ?? 0) * (move.times ?? 1);
  },0);
  const strength = battle.strength + battle.tempStrength;
  const hit = (base,times = 1,all = false) => (all ? enemies : [target]).reduce((sum,foe) => {
    const damage = Math.max(0,Math.floor((base + strength) * (battle.weak ? .75 : 1) *
      (foe.vulnerable ? 1.5 : 1))) * times;
    const net = Math.max(0,damage - foe.block);
    return sum + Math.min(net,foe.hp) + (net >= foe.hp ? 8 : 0);
  },0);
  const shield = amount => Math.min(Math.max(0,amount + battle.dexterity),Math.max(0,incoming - battle.block)) * .78;
  // Cast spare Defends to draw into an attack on the next turn.
  const redraw = battle.draw.length + battle.discard.length > 0 &&
    !battle.hand.some(entry => entry && cards[entry.key]?.type === 'attack') ? .85 : 0;
  if (partial) return .72 - 2 * burn;
  const values = {
    strike:() => hit(face+2*up), defend:() => Math.max(redraw,shield(face+2*up)), bash:() => hit(6+2*up)+2,
    bump:() => (face + 1 + up === 6 ? 2.7 : 1.5) + up,
    'sundering-strike':() => hit(face)+(face === 6 ? 2+up : 0),
    splitter:() => 5.5+face/4, hammer:() => hit(12+3*up), sand:() => 4.8+shield(2+2*up),
    balanced:() => hit(3+2*up)+shield(3+2*up), lucky:() => 4.1, uppercut:() => hit(1,3+up),
    jab:() => hit(3+2*up)+Math.min(7,2.6*(battle.dice.length-1)), quick:() => hit(6+2*up)+1,
    dash:() => shield(6+2*up)+.8, immolate:() => hit(5+2*up,1,true)-1.5, increment:() => 1.7+(face>=4 ? 1 : 0),
    whirlwind:() => hit(game.whirlwindDamage(card)+slots.length*(6+up),1,true), reset:() => 4.1, rapid:() => hit(2+up,5),
    boulder:() => hit(8+4*up)+2, angry:() => 9, shields:() => 2.5,
    impervious:() => shield(30+10*up), calculus:() => 5,
    'anvil-drop':() => hit(32+8*up)+shield(6),
    brace:() => shield(battle.block)+(battle.powers.shields ? battle.block*.6 : 0),
    'echo-gear':() => 5 + battle.hand.filter(hand => hand?.sockets.length && slotRules(hand).some(countdownCost)).length*2,
    'flint-wheel':() => 10 + up*3,
    'furnace-guard':() => shield(12+3*up),
    'guarded-cut':() => hit(5+2*up),
    'iron-charge':() => hit(15)-Math.min(blockCost,incoming)*.78,
    'layered-plate':() => 21,
    'loaded-forge':() => 10 + 3*up,
    'ratchet-guard':() => game.ratchetBlock(card) ? shield(game.ratchetBlock(card)) : 0,
    shieldbreaker:() => hit(7+3*up)+shield(Math.min(target.block,7+3*up)),
    'siege-engine':() => hit(12)+shield(12), spillover:() => 8, watchtower:() => 10,
    'battering-ram':() => hit(2*battle.block), 'battle-axe':() => hit(2*face),
    blight:() => target.poison * 2,
    broadsword:() => hit(face+2+up), buckler:() => shield(6+2*up), candle:() => -.5,
    'chocolate-cookie':() => 9, claw:() => hit(face)+1.7,
    'copper-shield':() => shield((2+up)*face),
    'crescent-moon-blade':() => battle.turn % 2 ? shield(face+2*up) : hit(face+2*up),
    'crystal-sword':() => hit((2+up)*face), dagger:() => hit(face+up), detonator:() => hit(target.poison),
    fireworks:() => hit((target.poison+target.weak+target.vulnerable+target.strength+target.block)*(1+up)),
    'half-moon-charm':() => up ? 10 : 6, 'iron-shield':() => shield(face+up),
    'juggling-ball':() => hit(face)+5, 'kite-shield':() => shield(8),
    'last-stand':() => game.hp < 12 && !battle.survive ? 12 : 1,
    'lightning-rod':() => hit(battle.rodCharge.get(card.id) ?? 0),
    'midnight-charm':() => 14, 'nail-bat':() => hit(face+3),
    'pea-shooter':() => hit(2+2*up), 'polar-star':() => hit(2*face),
    quarterstaff:() => hit(face)+(face === 4 ? 5 : 0),
    'rusty-sword':() => hit(game.hp*2 < game.maxHp ? face*2 : face),
    scissors:() => hit(6+2*up)+10, 'shield-bash':() => hit(battle.block),
    'sine-wave':() => up ? 5 : 3, singularity:() => face === 1 ? -1 : .5,
    slingshot:() => hit(1)+5, 'snake-eye-charm':() => 7,
    'thick-skin':() => shield(face)+Math.min(3,Math.max(0,incoming-battle.block)),
    'toxic-ooze':() => hit(face)+(face === 6 ? 4+up : 0),
  };
  const curse = card.statuses.includes('cursed') ? .55 : 1;
  const cardBurn = card.statuses.includes('cardBurn') ? 2 : 0;
  const ghost = slots.some(([die]) => die.statuses.includes('ghost')) ? 1 : 0;
  return (values[card.key]() * curse - cardBurn - 2*burn - blind - ghost) / Math.max(1,slots.length) - face*.024;
}

export function playthrough(seed,character = 'knight',{aggressive = false} = {}) {
  const game = new Game(seededRandom(seed),character);
  const actions = [];
  function click(action,value = '') { actions.push({action,value:String(value)}); }
  const fought = [];
  let lastBattle;
  for (let step = 0; step < 7000; step++) {
    if (game.phase === 'victory' || game.phase === 'defeat') return {game,actions,fought};
    if (game.phase === 'battle') {
      const {battle} = game;
      if (battle !== lastBattle) {
        fought.push({turn:game.map.turn,encounter:battle.encounter,kind:battle.kind,openingDice:game.openingDice});
        lastBattle = battle;
      }
      if (battle.pending) {
        const chosen = battle.pending.candidates.find(i => battle.hand[i]?.key === 'defend') ?? battle.pending.candidates[0];
        game.toggleDiscard(chosen);
        click('discard',chosen);
        game.confirmDiscard();
        click('confirm-discard');
        continue;
      }
      const bestTarget = battle.enemies.filter(foe => foe.hp > 0).sort((a,b) =>
        a.hp + a.block - a.vulnerable * 2 - (enemyIntent(a).damage ?? 0) -
        b.hp - b.block + b.vulnerable * 2 + (enemyIntent(b).damage ?? 0))[0];
      if (bestTarget && bestTarget.id !== battle.target) {
        game.targetEnemy(bestTarget.id);
        click('target',bestTarget.id);
      }
      if (!bestTarget) {
        game.endTurn();
        click('end-turn');
        continue;
      }
      const ranked = battle.hand.flatMap((card,index) => plansFor(game,card,index))
        .map(plan => ({plan,score:rate(game,plan)})).sort((a,b) => b.score - a.score);
      const best = ranked[0];
      if ((!best || best.score < 1.8) && battle.dice.length && battle.rerolls) {
        const id = battle.dice[0].id;
        game.reroll(id);
        click('die',id);
        click('reroll');
        continue;
      }
      if ((!best || best.score < 1) && battle.dice.length > 1) {
        const index = battle.hand.findIndex(card => card?.statuses.includes('stunned') &&
          cards[card.key].type === 'attack' && (priorities[card.key] ?? 3) >= 12);
        const die = battle.dice.find(entry => !entry.statuses.includes('dieBurn'));
        if (index !== -1 && die) {
          game.placeDie(die.id,index,-1);
          click('die',die.id);
          click('slot',index + ',-1');
          continue;
        }
      }
      if (best?.score > 0.45) {
        const {slots,index,partial} = best.plan;
        for (const [die,slot] of slots) {
          if (game.phase !== 'battle' || battle.hand[index] !== best.plan.card ||
            !game.placeDie(die.id,index,slot)) break;
          click('die',die.id);
          click('slot',index + ',' + slot);
        }
        if (!partial && game.phase === 'battle' && battle.hand[index] === best.plan.card && game.ready(battle.hand[index])) {
          if (!game.play(index)) throw new Error('Pilot attempted an invalid cast');
          click('play',index);
        }
        continue;
      }
      game.endTurn();
      click('end-turn');
    } else if (game.phase === 'map') {
      if (game.bossReady) {
        game.startBoss();
        click('boss');
        continue;
      }
      const reachable = frontier(game.map);
      const tiles = game.map.tiles.filter(tile => reachable.has(tile.id));
      const treasure = game.map.tiles.filter(tile => tile.chest !== undefined);
      function tileScore(tile) {
        if (tile.chest !== undefined) return 80;
        if (tile.kind === 'camp') return game.hp <= game.maxHp - game.restAmount() ? 90 : 28;
        if (tile.kind === 'shop') return game.gold >= 50 ? 45 : 2;
        if (tile.kind === 'event') return 16 + (game.hp < 25 ? 7 : 0);
        if (tile.kind === 'elite') return aggressive && game.hp > 29 ? 53 : game.hp > 37 && game.deck.filter(card => card.up).length > 5 ? 14 : -8;
        return aggressive && game.hp > 21 ? 38 : game.normalFights[game.act-1] < 4 && game.hp > 28 ? 20 : 7;
      }
      const distance = explorationDistance(game.map);
      const score = tile => {
        const expanded = explorationDistance({tiles:game.map.tiles.map(other => other === tile ? {...other,visited:true} : other)});
        return tileScore(tile) + treasure.filter(other => expanded.get(other.id) < distance.get(other.id)).length * 3;
      };
      const tile = tiles.map(tile => ({tile,score:score(tile)})).sort((a,b) => b.score-a.score)[0].tile;
      game.explore(tile.id);
      click('explore',tile.id);
    } else if (game.phase === 'reward') {
      if (game.takeRewardGold()) click('reward-gold');
      if (game.takeRewardRelic()) click('reward-relic');
      const key = preferred(game.rewardCards);
      if (game.battle.kind === 'boss' || (priorities[key] ?? 3) >= 10) {
        game.takeReward(key);
        click('open-reward-cards');
        click('reward',key);
      }
      game.leaveRewards();
      click('leave-rewards');
    } else if (game.phase === 'event') {
      const options = game.event.options.map(option => option[2]).filter(key => game.canEvent(key));
      const key = [
        ...(game.hp < game.maxHp-8 ? ['heal','small-heal','vent-heal'] : []),
        'event-upgrade','event-relic','event-uncommon','event-double','event-reward','event-common','event-remove',
        'heal','small-heal','vent-heal','leave',
      ].find(key => options.includes(key)) ?? options[0];
      game.takeEvent(key);
      click('event',key);
    } else if (game.phase === 'shop') {
      const items = game.shop.options.filter(item => game.canShop(item.key));
      const relicRanks = {spark:40,iron:30,tendon:30,reserve:22,windfall:35,dice:14,rhythm:14,thorns:19,volley:18};
      const score = item => (item.kind === 'card' ? (priorities[item.key] ?? 2) : (relicRanks[item.key] ?? 13)) -
        item.price / 50;
      const available = items.sort((a,b) => score(b)-score(a)).find(item => score(item) > 7)?.key ??
        (game.deck.length > 15 && game.canShop('remove') ? 'remove' : null);
      if (available) {
        game.takeWare(available);
        click('shop',available);
      } else {
        game.leaveShop();
        click('leave-shop');
      }
    } else if (game.phase === 'choice') {
      const {mode,options} = game.choice;
      const target = mode === 'new' ? preferred(options) : mode === 'relic' ? options[0] :
        (options.find(card => card.key === (mode === 'upgrade' ? 'strike' : 'defend')) || options[0]).id;
      game.choose(target);
      click(typeof target === 'number' ? 'choose-id' : 'choose-key',target);
    } else if (game.phase === 'treasure') {
      game.takeTreasure();
      click('treasure');
    } else if (game.phase === 'camp') {
      const rest = game.hp <= game.maxHp - 9 || !game.deck.some(canUpgrade);
      game.camp(rest);
      click('camp',rest ? 'rest' : 'upgrade');
    }
  }
  throw new Error('Pilot did not finish the campaign');
}
