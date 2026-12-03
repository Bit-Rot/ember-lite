import {cards, characters, events} from './content.mjs';
import {actAt, bossDue, createCampaign, frontier, nextBoss, revealTreasureWave} from './campaign-map.mjs';
import {encounterPools, encounters, foes} from './encounters.mjs';
import {ordinaryRelics, relics} from './relics.mjs';
import {statuses} from './statuses.mjs';

const TABLES = {normal:[3,37], elite:[10,40], event:[3,34]};
const GOLD = {normal:[10,20], elite:[25,35], event:[10,20]};
const CARD_PRICES = {common:50, uncommon:75, rare:150};
const RELIC_PRICES = {common:175, uncommon:225, rare:275};
const RELIC_ODDS = {elite:[55,85], shop:[55,85]};
const BOSS_RELICS = ['emberCore','forgeCore'];
const d6 = rng => Math.floor(rng() * 6) + 1;
const scaled = (base, strength, weak, vulnerable = 0) =>
  Math.floor(Math.max(0, base + strength) * (weak ? 0.75 : 1) * (vulnerable ? 1.5 : 1));

export function seededRandom(seed) {
  let state = 2166136261;
  for (const char of String(seed)) state = Math.imul(state ^ char.codePointAt(0), 16777619);
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(items, rng) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; --i) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function slotRules(instance) {
  const spec = cards[instance.key];
  return (instance.up ? spec.upgradedSlots : spec.slots).flatMap(rule =>
    rule === '**' || rule === '***' ? Array(rule.length).fill(rule) : [rule]);
}

export function accepts(rule, value) {
  if (rule === '*' || rule.startsWith('*') || rule.startsWith('(')) return true;
  if (rule === 'O') return value % 2 === 1;
  if (rule === 'E') return value % 2 === 0;
  if (rule.endsWith('+')) return value >= Number(rule.slice(0, -1));
  if (rule.endsWith('-')) return value <= Number(rule.slice(0, -1));
  return value === Number(rule);
}

export function countdownTarget(instance) {
  const rule = slotRules(instance)[0];
  return rule.startsWith('(') ? Number(rule.slice(1, -1)) : 0;
}

export function enemyIntent(enemy) {
  const move = foes[enemy.key].moves[enemy.next];
  const {summon, ...intent} = move;
  const available = summon && !enemy.summoned && !enemy.spawned;
  return {
    ...intent,
    ...(available ? {summon} : summon ? {block:3} : {}),
    damage: move.damage === undefined ? undefined : scaled(move.damage, enemy.strength, enemy.weak),
  };
}

export function canUpgrade(card) {
  const spec = cards[card.key];
  return !card.up && (spec.text !== spec.upgraded || spec.slots.join() !== spec.upgradedSlots.join());
}

export class Game {
  constructor(rng = Math.random, character = 'knight') {
    const {starters, pool} = characters[character];
    this.rng = rng;
    const seed = Math.floor(rng() * 4294967296);
    this.map = createCampaign(seed);
    this.encounterStreams = encounterPools.map((pools,act) => Object.fromEntries(
      Object.entries(pools).map(([tier,items]) => [tier,{items,bag:[],rng:seededRandom(seed + ':' + act + ':' + tier)}]),
    ));
    this.eventStream = {items:events,bag:[],rng:seededRandom(seed + ':events')};
    this.shopRng = seededRandom(seed + ':shop');
    this.lootRng = seededRandom(seed + ':loot');
    this.normalFights = [0,0,0];
    this.gold = 99;
    this.paidRemovals = 0;
    this.character = character;
    this.pool = pool;
    this.id = 0;
    this.maxHp = 48;
    this.hp = this.maxHp;
    this.rareOffset = -5;
    this.deck = starters.map(key => this.makeCard(key));
    this.relics = [];
    this.draft = [...this.sample(pool.common, 7), ...this.sample(pool.uncommon, 3)];
    this.selected = new Set();
    this.phase = 'draft';
  }

  makeCard(key, up = false) { return {id: ++this.id, key, up}; }
  sample(items, count) { return shuffled(items, this.rng).slice(0, count); }
  has(relic) { return this.relics.includes(relic); }

  reward(source, forced = null) {
    const options = [];
    for (let i = 0; i < 3; i++) {
      let rarity = forced;
      if (!rarity) {
        const [rare, uncommon] = TABLES[source];
        const offset = source === 'event' ? 0 : this.rareOffset;
        const roll = this.rng() * 100;
        rarity = roll < rare + offset ? 'rare' : roll < rare + offset + uncommon ? 'uncommon' : 'common';
        if (source === 'normal' || source === 'elite') {
          this.rareOffset = rarity === 'rare' ? -5 : Math.min(40, this.rareOffset + 1);
        }
      }
      const remaining = this.pool[rarity].filter(key => !options.includes(key));
      options.push(this.sample(remaining, 1)[0]);
    }
    return options;
  }

  selectDraft(key) {
    if (this.phase !== 'draft' || !this.draft.includes(key)) return false;
    if (this.selected.delete(key)) return true;
    if (this.selected.size >= 3) return false;
    this.selected.add(key);
    return true;
  }

  confirmDraft() {
    if (this.phase !== 'draft' || this.selected.size !== 3) return false;
    this.deck.push(...[...this.selected].map(key => this.makeCard(key)));
    this.advance();
    return true;
  }

  get act() { return actAt(this.map.turn + Number(this.phase === 'map')); }
  get bossDeadline() { return this.phase === 'battle' && this.battle.kind === 'boss' ? this.map.turn : nextBoss(this.map); }
  get bossReady() { return this.phase === 'map' && bossDue(this.map); }
  get openingDice() { return 3 + BOSS_RELICS.filter(key => this.has(key)).length; }

  bagDraw(stream) {
    if (!stream.bag.length) {
      stream.bag = shuffled(stream.items,stream.rng);
      if (stream.bag.length > 1 && stream.bag.at(-1) === stream.last) {
        [stream.bag[0],stream.bag[stream.bag.length-1]] = [stream.bag.at(-1),stream.bag[0]];
      }
    }
    stream.last = stream.bag.pop();
    return stream.last;
  }

  advance() {
    this.phase = 'map';
    this.choice = null;
    this.battle = null;
    revealTreasureWave(this.map);
  }

  explore(id) {
    if (this.phase !== 'map' || this.bossReady || !nextBoss(this.map) || !frontier(this.map).has(id)) return false;
    const tile = this.map.tiles.find(entry => entry.id === id);
    tile.visited = true;
    this.map.last = id;
    this.map.turn++;
    if (tile.chest !== undefined) {
      this.treasure = this.dropRelic('treasure',tile.chest);
      delete tile.chest;
      this.phase = 'treasure';
      return true;
    }
    const act = actAt(this.map.turn) - 1;
    if (tile.kind === 'normal' || tile.kind === 'elite') {
      const tier = tile.kind === 'elite' ? 'elite' : this.normalFights[act]++ < 4 ? 'easy' : 'hard';
      return this.startBattle(this.bagDraw(this.encounterStreams[act][tier]));
    }
    this.phase = tile.kind;
    if (this.phase === 'event') {
      this.event = this.bagDraw(this.eventStream);
      this.eventOffers = new Map();
    }
    if (this.phase === 'shop') this.stockShop();
    return true;
  }

  startBoss() {
    if (!this.bossReady) return false;
    this.map.turn++;
    for (const tile of this.map.tiles) delete tile.chest;
    return this.startBattle(this.bagDraw(this.encounterStreams[actAt(this.map.turn) - 1].boss));
  }

  makeEnemy(key,id,offset = 0) {
    const spec = foes[key];
    const hp = spec.hp[0] + Math.floor(this.rng() * (spec.hp[1] - spec.hp[0] + 1));
    return {id,key,hp,maxHp:hp,next:offset % spec.moves.length,block:0,strength:0,weak:0,vulnerable:0,poison:0};
  }

  startBattle(key) {
    const encounter = encounters[key];
    const enemies = encounter.enemies.map((foe,i) => this.makeEnemy(foe,i,
      encounter.enemies.slice(0,i).filter(other => other === foe).length));
    if (encounter.reserves) {
      const recruit = this.sample(encounter.reserves,1)[0];
      enemies.push(this.makeEnemy(recruit,enemies.length));
    }
    this.phase = 'battle';
    this.battle = {
      encounter:key, kind:['easy','hard'].includes(encounter.tier) ? 'normal' : encounter.tier,
      enemies, target:0, turn:0, draw:shuffled(this.deck,this.rng), discard:[], exhaust:[],
      exerted:[], waiting:new Set(), rodCharge:new Map(), fury:0, reduce:0, survive:false,
      hand:Array(6).fill(null), dice:[], rerolls:0, block:0, weak:0, tempStrength:0,
      strength:Number(this.has('iron')) + Number(this.has('tendon')),
      dexterity:Number(this.has('leather')) + Number(this.has('footing')),
      thorns:3 * Number(this.has('thorns')) + 2 * Number(this.has('bramble')),
      plating:2 * Number(this.has('scales')), attacks:0, statusQueue:[], carried:[], notice:'',
      powers:{angry:0, calculus:0, shields:false}, pending:null, line:'', hit:[], lost:0,
    };
    for (let i = 0; i < 6; i++) this.fill(i);
    if (this.has('polish')) for (const hand of this.battle.hand) if (hand) this.temper(hand);
    if (this.has('balm')) this.heal(2);
    for (const enemy of enemies) {
      enemy.weak += Number(this.has('hush'));
      enemy.vulnerable += Number(this.has('fracture'));
      if (this.has('volley')) this.damageEnemy(enemy,4);
    }
    if (!this.clearBattleIfDone()) this.startTurn();
    return true;
  }

  fill(index) {
    const battle = this.battle;
    if (battle.waiting.has(index)) return;
    if (!battle.draw.length && battle.discard.length) {
      battle.draw = shuffled(battle.discard, this.rng);
      battle.discard = [];
    }
    const instance = battle.draw.pop();
    battle.hand[index] = instance ? {
      ...instance, charge:0, sockets:slotRules(instance).map(() => []), statuses:[],
    } : null;
  }

  temper(hand) {
    hand.up = true;
    hand.sockets = slotRules(hand).map(() => []);
  }

  addDie(value = d6(this.rng), effects = []) {
    const die = {id:++this.id,value,statuses:effects};
    this.battle.dice.push(die);
    return die;
  }

  startTurn() {
    const battle = this.battle;
    battle.turn++;
    battle.reduce = 0;
    battle.discard.push(...battle.exerted);
    battle.exerted.length = 0;
    const waiting = [...battle.waiting];
    battle.waiting.clear();
    for (const index of waiting) this.fill(index);
    if (!battle.powers.shields) battle.block = 0;
    battle.strength += battle.powers.angry;
    battle.tempStrength = 0;
    const opening = battle.turn === 1;
    const third = battle.turn % 3 === 0;
    battle.rerolls = 1 + Number(third && this.has('cycle'));
    battle.block += battle.plating + 5 * Number(opening && this.has('bulwark'));
    const roll = this.openingDice + Number(third && this.has('dice')) + Number(third && this.has('rhythm')) +
      Number(opening && this.has('opening')) + Number(!opening && !battle.attacks && this.has('patience'));
    battle.attacks = 0;
    battle.dice = [];
    const openingRoll = Array.from({length:roll},() => this.addDie());
    this.applyStatuses(openingRoll);
    battle.dice.push(...battle.carried);
    battle.carried = [];
    const nailBats = battle.hand.filter(card => card?.key === 'nail-bat');
    if (nailBats.length) {
      const hpBefore = this.hp;
      for (const _ of nailBats) this.damagePlayer(2, {piercing:true});
      const lost = hpBefore - this.hp;
      if (lost) battle.line = 'Nail Bat · Lost ' + lost + ' HP';
      if (this.clearBattleIfDone()) return;
    }
    if (this.has('spark')) {
      for (const enemy of battle.enemies) this.damageEnemy(enemy, 3);
      this.clearBattleIfDone();
    }
  }

  applyStatuses(openingRoll) {
    const {battle} = this;
    const order = id => id === 'frozen' ? 0 : 1;
    for (const {id,count} of battle.statusQueue.sort((a,b) => order(a.id)-order(b.id))) {
      const picks = statuses[id].target === 'card' ? battle.hand.filter(Boolean) : openingRoll;
      const eligible = picks.filter(item => !item.statuses.includes(id) &&
        (id !== 'blind' || !item.statuses.includes('frozen')));
      const affected = id === 'frozen' ? eligible.sort((a,b) => b.value-a.value || a.id-b.id) : shuffled(eligible,this.rng);
      for (const item of affected.slice(0,count)) {
        item.statuses.push(id);
        if (id === 'frozen') item.value = 1;
      }
    }
    battle.statusQueue = [];
  }

  targetEnemy(id) {
    if (this.phase !== 'battle' || !this.battle.enemies.find(e => e.id === id && e.hp > 0)) return false;
    this.battle.target = id;
    return true;
  }

  findDie(id) {
    const loose = this.battle.dice.find(die => die.id === id);
    if (loose) return {die:loose};
    for (const hand of this.battle.hand) {
      if (!hand) continue;
      for (const socket of hand.sockets) {
        const die = socket.find(entry => entry.id === id);
        if (die) return {die, socket};
      }
    }
    return null;
  }

  chargeOf(die) { return die.value + (this.has('chemical') ? 2 : 0); }

  remaining(hand, reveal = false) {
    const dice = hand.sockets[0];
    if (!reveal && dice.some(die => die.statuses.includes('blind'))) return null;
    return Math.max(0,countdownTarget(hand)-hand.charge-dice.reduce((sum,die) => sum+this.chargeOf(die),0));
  }

  canPlace(id,index,socketIndex) {
    if (this.phase !== 'battle' || this.battle.pending) return false;
    const hand = this.battle.hand[index];
    const source = this.findDie(id);
    if (!hand || !source) return false;
    if (socketIndex === -1) return hand.statuses.includes('stunned');
    if (!this.canUse(hand) || hand.statuses.includes('stunned') || !hand.sockets[socketIndex]) return false;
    const destination = hand.sockets[socketIndex];
    if (source.socket === destination) return true;
    if (countdownTarget(hand)) {
      const known = destination.filter(die => !die.statuses.includes('blind'));
      return hand.charge + known.reduce((sum,die) => sum+this.chargeOf(die),0) < countdownTarget(hand);
    }
    if (destination.length) return false;
    if (source.die.statuses.includes('blind')) return true;
    const rule = slotRules(hand)[socketIndex];
    if (rule === '**' || rule === '***') {
      return hand.sockets.flat().every(die => die.id === id || die.statuses.includes('blind') || die.value === source.die.value);
    }
    return accepts(rule,source.die.value);
  }

  validCommit(hand) {
    const match = hand.sockets[0][0]?.value;
    return slotRules(hand).every((rule,index) => {
      const value = hand.sockets[index][0]?.value;
      return rule === '**' || rule === '***' ? value === match : accepts(rule,value);
    });
  }

  spendDice(dice) {
    for (const die of dice) if (die.statuses.includes('dieBurn')) this.damagePlayer(2,{piercing:true});
    return dice.some(die => die.statuses.includes('ghost'));
  }

  detach(source) {
    const list = source.socket ?? this.battle.dice;
    list.splice(list.indexOf(source.die), 1);
  }

  placeDie(id, index, socketIndex) {
    if (!this.canPlace(id, index, socketIndex)) return false;
    const source = this.findDie(id);
    const hand = this.battle.hand[index];
    if (socketIndex === -1) {
      this.detach(source);
      this.battle.lost = 0;
      this.spendDice([source.die]);
      hand.statuses = hand.statuses.filter(id => id !== 'stunned');
      this.battle.notice = cards[hand.key].name + ' unlocked';
      this.battle.line = this.battle.notice;
      this.clearBattleIfDone();
      return true;
    }
    const destination = hand.sockets[socketIndex];
    if (source.socket === destination) return true;
    this.detach(source);
    destination.push(source.die);
    return true;
  }

  returnDie(id) {
    if (this.phase !== 'battle' || this.battle.pending) return false;
    const source = this.findDie(id);
    if (!source?.socket) return false;
    this.detach(source);
    this.battle.dice.push(source.die);
    return true;
  }

  reroll(id) {
    const battle = this.battle;
    if (this.phase !== 'battle' || battle.pending || battle.rerolls <= 0) return false;
    const source = this.findDie(id);
    if (!source) return false;
    this.detach(source);
    battle.rerolls--;
    battle.tempStrength += battle.powers.calculus;
    return this.addDie(d6(this.rng),source.die.statuses.filter(id => id !== 'frozen'));
  }

  ready(hand) {
    if (!hand || !this.canUse(hand) || hand.statuses.includes('stunned')) return false;
    return countdownTarget(hand) ? [0,null].includes(this.remaining(hand)) : hand.sockets.every(socket => socket.length > 0);
  }

  canUse(hand) {
    return hand.key !== 'polar-star' || this.battle.turn % 2 === Number(hand.up);
  }

  loseEnemyHp(enemy, amount) {
    enemy.hp = Math.max(0, enemy.hp - amount);
    if (!this.battle.hit.includes(enemy.id)) this.battle.hit.push(enemy.id);
    const phase = foes[enemy.key].phase;
    if (enemy.hp === 0 && phase) this.transformEnemy(enemy,phase);
  }

  transformEnemy(enemy,key) {
    const next = this.makeEnemy(key,enemy.id);
    next.changed = true;
    Object.assign(enemy,next);
  }

  damageEnemy(enemy, damage) {
    if (!enemy || enemy.hp <= 0) return;
    const block = Math.min(enemy.block, damage);
    enemy.block -= block;
    this.loseEnemyHp(enemy,damage - block);
  }

  hit(base, times = 1, all = false) {
    const battle = this.battle;
    for (const enemy of battle.enemies) {
      if (!all && enemy.id !== battle.target) continue;
      const damage = scaled(base, battle.strength + battle.tempStrength, battle.weak, enemy.vulnerable);
      for (let i = 0; i < times && enemy.hp > 0; i++) this.damageEnemy(enemy, damage);
    }
  }

  block(base) { this.battle.block += Math.max(0, base + this.battle.dexterity); }

  damagePlayer(amount, {piercing = false} = {}) {
    if (this.hp <= 0) return;
    const battle = this.battle;
    const blocked = piercing ? 0 : Math.min(battle.block,amount);
    battle.block -= blocked;
    let lost = Math.min(this.hp,amount - blocked);
    if (lost === this.hp && battle.survive) {
      lost--;
      battle.survive = false;
    }
    this.hp -= lost;
    battle.lost += lost;
    if (!lost) return;
    for (const card of battle.hand) {
      if (card?.key === 'lightning-rod') {
        battle.rodCharge.set(card.id,(battle.rodCharge.get(card.id) ?? 0) + lost);
      }
    }
  }

  waitToRefill(index) {
    const battle = this.battle;
    const hand = battle.hand[index];
    const original = this.deck.find(card => card.id === hand.id);
    const pile = cards[hand.key].exert ? battle.exerted : battle.discard;
    pile.push(original);
    battle.hand[index] = null;
    battle.waiting.add(index);
  }

  play(index) {
    if (this.phase !== 'battle' || this.battle.pending) return false;
    const battle = this.battle;
    const hand = battle.hand[index];
    if (!this.ready(hand)) return false;
    const activation = {
      target:battle.enemies.find(enemy => enemy.id === battle.target && enemy.hp > 0),
      input:hand.sockets[0][0],
      rodCharge:battle.rodCharge.get(hand.id) ?? 0,
      currentBlock:battle.block,
    };
    battle.hit = [];
    battle.lost = 0;
    const spec = cards[hand.key];
    battle.line = spec.name;
    battle.notice = '';
    const countdown = countdownTarget(hand);
    const left = countdown ? this.remaining(hand,true) : 0;
    const valid = countdown || this.validCommit(hand);
    const ghost = this.spendDice(hand.sockets.flat());
    if (left) {
      hand.charge = countdown - left;
      hand.sockets[0].length = 0;
      if (ghost) this.consumeCard(index,true);
      this.clearBattleIfDone();
      return true;
    }

    const cursed = valid && hand.statuses.includes('cursed') && this.rng() < 0.5;
    const resolved = valid && !cursed;
    if (valid && hand.statuses.includes('cardBurn')) this.damagePlayer(2,{piercing:true});
    if (!valid) battle.notice = 'Blind dice failed the socket rule';
    if (cursed) battle.notice = 'Cursed card fizzled';
    if (battle.notice) battle.line += ' · ' + battle.notice;
    this.consumeCard(index,ghost,resolved);
    if (resolved && this.hp > 0) {
      const repeats = battle.fury > 0 ? 2 : 1;
      battle.fury -= repeats - 1;
      if (hand.key === 'battering-ram') battle.block = 0;
      if (hand.key === 'lightning-rod') battle.rodCharge.delete(hand.id);
      for (let cast = 0; cast < repeats && this.hp > 0; cast++) {
        this.resolveCard(hand,index,activation,cast !== 0);
      }
      if (spec.type === 'attack' && ++battle.attacks % 3 === 0 && this.has('ricochet')) {
        const [enemy] = this.sample(battle.enemies.filter(foe => foe.hp > 0),1);
        if (enemy) this.damageEnemy(enemy,3);
      }
    }
    this.clearBattleIfDone();
    return true;
  }

  consumeCard(index,ghost,resolved = true) {
    const battle = this.battle;
    const hand = battle.hand[index];
    const spec = cards[hand.key];
    const exhaust = ghost || spec.oncePerBattle || spec.type === 'power' || hand.key === 'impervious';
    if (spec.reusable && resolved && !exhaust) {
      hand.used = true;
      hand.charge = 0;
      hand.sockets.forEach(socket => { socket.length = 0; });
    } else if (spec.exert && !exhaust) {
      this.waitToRefill(index);
    } else {
      if (exhaust) {
        battle.exhaust.push(hand);
        battle.rodCharge.delete(hand.id);
      }
      this.fill(index);
      if (!exhaust) battle.discard.push(this.deck.find(card => card.id === hand.id));
      if (!battle.hand[index]) this.fill(index);
    }
  }

  resolveCard(hand, index, activation, repeated) {
    const battle = this.battle;
    const {input,target} = activation;
    const value = input?.value;
    const up = Number(hand.up);
    switch (hand.key) {
      case 'strike': this.hit(4 + 2 * up); break;
      case 'defend': this.block(4 + 2 * up); break;
      case 'bash': this.hit(6 + 2 * up); target.vulnerable += 2 + up; break;
      case 'splitter':
        this.addDie(Math.floor(value / 2));
        this.addDie(Math.ceil(value / 2));
        battle.rerolls += up;
        break;
      case 'hammer': this.hit(12 + 6 * up); break;
      case 'sand': this.block(2 + 2 * up); this.addDie(); break;
      case 'balanced': this.hit(3 + 2 * up); this.block(3 + 2 * up); break;
      case 'lucky': this.addDie(); battle.rerolls += up; break;
      case 'uppercut': this.hit(1, 3 + up); break;
      case 'jab': this.hit(3 + 2 * up); battle.tempStrength += 2 + up; break;
      case 'quick': this.hit(5); battle.rerolls += 1 + up; break;
      case 'dash': this.block(5); battle.rerolls += 1 + up; break;
      case 'immolate': this.damagePlayer(1,{piercing:true}); this.hit(5 + 2 * up, 1, true); break;
      case 'increment': this.addDie(value + 1); break;
      case 'whirlwind': this.hit(3, value + up, true); break;
      case 'reset': {
        const candidates = battle.hand.map((card, i) => card && i !== index ? i : -1).filter(i => i >= 0);
        if (candidates.length) battle.pending = {candidates, selected:new Set(), min:up ? 0 : 1, max:1 + up};
        else this.addDie();
        break;
      }
      case 'rapid': this.hit(2 + up, 5); break;
      case 'boulder': this.hit(8 + 4 * up); target.weak++; target.vulnerable++; break;
      case 'angry': battle.powers.angry += 2 + up; break;
      case 'shields': battle.powers.shields = true; break;
      case 'impervious': this.block(30 + 10 * up); break;
      case 'calculus': battle.powers.calculus += 1 + up; break;
      default: this.resolveWarriorCard(hand.key,up,activation,repeated);
    }
  }

  resolveWarriorCard(key, up, {target,input,currentBlock,rodCharge}, repeated) {
    const battle = this.battle;
    const value = input?.value;
    switch (key) {
      case 'battering-ram': if (currentBlock) this.hit(2 * currentBlock); break;
      case 'battle-axe': case 'polar-star': this.hit(2 * value); break;
      case 'blight': if (target) target.poison *= 2; break;
      case 'boomerang': this.hit(2 * value); this.damagePlayer(up ? 3 : value); break;
      case 'boxing-gloves':
        if (value === 1) battle.reduce += 1 + up;
        else this.hit(value);
        break;
      case 'broadsword': this.hit(value + 2 + up); break;
      case 'buckler': this.block(4); break;
      case 'candle': this.damagePlayer(1,{piercing:true}); this.addDie(value + (up ? 1 : -1)); break;
      case 'chocolate-cookie': battle.fury++; break;
      case 'claw': case 'toxic-ooze':
        this.hit(value);
        if (target?.hp > 0) target.poison += key === 'claw' ? 1 : value === 6 ? 2 + up : 0;
        break;
      case 'copper-shield': this.block(2 * (value + up)); break;
      case 'crescent-moon-blade':
        if (battle.turn % 2 === 0) this.hit(value + 2 * up);
        else this.block(value + 2 * up);
        break;
      case 'crystal-sword': this.hit(3 * value); break;
      case 'dagger': case 'sword': this.hit(value + up); break;
      case 'detonator': if (target?.poison) this.hit(target.poison); break;
      case 'fireworks': {
        const stacks = target ? target.block + target.strength + target.weak + target.vulnerable + target.poison : 0;
        if (stacks > 0) this.hit(stacks * (1 + up));
        break;
      }
      case 'half-moon-charm':
        if (up) this.splitDie(6);
        else this.addDie(6);
        break;
      case 'iron-shield': case 'small-shield': this.block(value + up); break;
      case 'juggling-ball': this.hit(value); this.addDie(); break;
      case 'kite-shield': this.block(8); break;
      case 'last-stand': battle.survive = true; break;
      case 'lightning-rod': if (rodCharge) this.hit(rodCharge); break;
      case 'midnight-charm': this.addDie(6); this.addDie(6); break;
      case 'nail-bat': this.hit(value + 3); break;
      case 'pea-shooter': this.hit(2 + 2 * up); break;
      case 'quarterstaff':
        this.hit(value);
        if (value === 4) this.returnInput(input,repeated);
        break;
      case 'rusty-sword': this.hit(this.hp * 2 < this.maxHp ? 2 * value : value); break;
      case 'scissors': this.hit(value); this.splitDie(value); break;
      case 'shield-bash': if (currentBlock) this.hit(currentBlock); break;
      case 'sine-wave':
        for (let i = 0; i < 1 + up; i++) {
          this.addDie(Math.min(value + 1,6));
          if (value === 6) this.addDie(1);
        }
        if (!up && value > 1) this.addDie(value - 1);
        break;
      case 'singularity': this.addDie(1); break;
      case 'slingshot': this.hit(6); this.addDie(d6(this.rng),input.statuses.filter(id => id !== 'frozen')); break;
      case 'snake-eye-charm': this.addDie(1); this.addDie(1); break;
      case 'spiked-shield':
        if (value % 2 === 0) this.hit(value);
        else this.block(value);
        break;
      case 'target-shield': this.block(value); break;
      case 'thick-skin':
        this.block(value);
        battle.reduce += up;
        this.returnInput(input,repeated);
        break;
    }
  }

  splitDie(value) {
    const first = 1 + Math.floor(this.rng() * (value - 1));
    this.addDie(first);
    this.addDie(value - first);
  }

  returnInput(input, repeated) {
    if (repeated) this.addDie(input.value);
    else this.battle.dice.push(input);
  }

  toggleDiscard(index) {
    const discard = this.battle?.pending;
    if (!discard?.candidates.includes(index)) return false;
    if (discard.selected.delete(index)) return true;
    if (discard.selected.size >= discard.max) {
      if (discard.max !== 1) return false;
      discard.selected.clear();
    }
    discard.selected.add(index);
    return true;
  }

  confirmDiscard() {
    const battle = this.battle;
    const pending = battle?.pending;
    if (!pending || pending.selected.size < pending.min) return false;
    const discarded = [];
    for (const index of pending.selected) {
      const hand = battle.hand[index];
      battle.dice.push(...hand.sockets.flat());
      discarded.push(this.deck.find(card => card.id === hand.id));
      this.fill(index);
    }
    battle.discard.push(...discarded);
    for (const index of pending.selected) if (!battle.hand[index]) this.fill(index);
    battle.pending = null;
    this.addDie();
    return true;
  }

  endTurn() {
    const battle = this.battle;
    if (this.phase !== 'battle' || battle.pending) return false;
    battle.hit = [];
    battle.notice = '';
    battle.lost = 0;
    const unused = [...battle.dice];
    for (const [index,hand] of battle.hand.entries()) {
      if (!hand) continue;
      const countdown = countdownTarget(hand);
      let ghost = false;
      if (countdown) {
        hand.charge = countdown - this.remaining(hand,true);
        ghost = this.spendDice(hand.sockets.flat());
      } else {
        unused.push(...hand.sockets.flat());
      }
      hand.statuses = [];
      hand.sockets.forEach(socket => { socket.length = 0; });
      if (ghost) this.consumeCard(index,true);
      else if (hand.used) this.waitToRefill(index);
    }
    if (this.has('reserve')) battle.carried = unused.map(die => ({...die,statuses:[]}));
    if (this.clearBattleIfDone()) return true;
    battle.weak = Math.max(0, battle.weak - 1);
    for (const enemy of battle.enemies) enemy.changed = false;
    for (const enemy of [...battle.enemies]) {
      if (enemy.hp <= 0 || this.hp <= 0) continue;
      if (enemy.poison) {
        enemy.poison--;
        this.loseEnemyHp(enemy,enemy.poison+1);
        if (enemy.hp === 0 || enemy.changed) continue;
      }
      const move = enemyIntent(enemy);
      enemy.block = 0;
      if (move.damage !== undefined) {
        for (let i = 0; i < (move.times ?? 1) && this.hp > 0 && enemy.hp > 0; i++) {
          const hp = this.hp;
          this.damagePlayer(Math.max(0,move.damage - battle.reduce));
          if (this.hp < hp && battle.plating) battle.plating--;
          if (battle.thorns) this.damageEnemy(enemy,battle.thorns);
          if (enemy.changed) break;
        }
      }
      if (enemy.changed) continue;
      if (enemy.hp > 0) {
        if (move.status) battle.statusQueue.push(move.status);
        if (move.transform) {
          this.transformEnemy(enemy,move.transform);
          continue;
        }
        if (move.summon && !enemy.summoned && !enemy.spawned && battle.enemies.filter(foe => foe.hp > 0).length < 4) {
          const [key] = this.sample(move.summon,1);
          const spawned = this.makeEnemy(key,battle.enemies.length);
          spawned.spawned = true;
          battle.enemies.push(spawned);
          enemy.summoned = true;
        }
        battle.weak += move.weak ?? 0;
        enemy.block += move.block ?? 0;
        enemy.strength += move.strength ?? 0;
        battle.strength -= move.sap ?? 0;
        battle.dexterity -= move.sap ?? 0;
      }
      enemy.weak = Math.max(0, enemy.weak - 1);
      enemy.vulnerable = Math.max(0, enemy.vulnerable - 1);
      enemy.next = (enemy.next + 1) % foes[enemy.key].moves.length;
    }
    battle.line = battle.lost > 0 ? 'Lost ' + battle.lost + ' HP' : 'Turn complete';
    if (!this.clearBattleIfDone()) this.startTurn();
    return true;
  }

  clearBattleIfDone() {
    const battle = this.battle;
    if (this.hp <= 0) {
      this.hp = 0;
      this.phase = 'defeat';
      return true;
    }
    const living = battle.enemies.filter(enemy => enemy.hp > 0);
    if (living.length) {
      if (!living.some(enemy => enemy.id === battle.target)) battle.target = living[0].id;
      return false;
    }
    const {kind} = battle;
    this.rewardRelic = undefined;
    this.rewardGold = 0;
    if (kind === 'boss') {
      if (this.map.turn === 48) {
        this.phase = 'victory';
        return true;
      }
      this.heal(this.maxHp);
      this.rewardRelic = BOSS_RELICS[actAt(this.map.turn)-1];
      this.addRelic(this.rewardRelic);
      this.rewardCards = this.reward('normal','rare');
    } else {
      const [min,max] = GOLD[kind];
      this.rewardGold = min + Math.floor(this.lootRng() * (max-min+1)) +
        5 * Number(kind !== 'event' && this.has('bounty'));
      this.gold += this.rewardGold;
      if (kind === 'elite') {
        this.rewardRelic = this.dropRelic('elite');
        if (this.rewardRelic) this.addRelic(this.rewardRelic);
      }
      this.rewardCards = this.reward(kind);
    }
    this.phase = 'reward';
    return true;
  }

  takeReward(key = null) {
    if (this.phase !== 'reward' || (key && !this.rewardCards.includes(key))) return false;
    if (key) this.deck.push(this.makeCard(key));
    this.advance();
    return true;
  }

  canEvent(action) {
    const threshold = {'event-uncommon':6, 'event-double':3, 'event-relic':5}[action];
    if (threshold && this.hp <= threshold) return false;
    if (action === 'event-upgrade' || action === 'event-double') return this.deck.some(canUpgrade);
    if (action === 'event-relic') return ordinaryRelics.some(key => !this.has(key));
    if (action === 'event-remove') return this.deck.length > 6;
    return true;
  }

  takeEvent(action) {
    if (this.phase !== 'event' || !this.canEvent(action) || !this.event.options.some(option => option[2] === action)) return false;
    if (action.startsWith('fight:')) return this.startBattle(action.slice(6));
    const heal = {heal:12, 'small-heal':7, 'vent-heal':8}[action];
    if (heal) this.heal(heal);
    switch (action) {
      case 'event-uncommon': this.openChoice('event','new','uncommon',true,6); return true;
      case 'event-common': this.openChoice('event','new','common'); return true;
      case 'event-reward': this.openChoice('event','new'); return true;
      case 'event-transform': this.openChoice('event','transform'); return true;
      case 'event-upgrade': this.openChoice('event','upgrade'); return true;
      case 'event-remove': this.openChoice('event','remove'); return true;
      case 'event-relic': this.openChoice('event','relic',null,false,5); return true;
      case 'event-double': this.hp -= 3; this.randomUpgrades(2); break;
    }
    this.advance();
    return true;
  }

  openChoice(origin, mode, rarity = null, up = false, cost = 0) {
    let options;
    if (mode === 'new' || mode === 'relic') {
      const cacheKey = mode + ':' + rarity;
      const cache = origin === 'event' ? this.eventOffers : null;
      options = cache?.get(cacheKey);
      if (!options) {
        options = mode === 'new' ? this.reward(origin, rarity) :
          this.sample(ordinaryRelics.filter(key => !this.has(key)),3);
        cache?.set(cacheKey, options);
      }
    } else options = this.deck.filter(card => mode !== 'upgrade' || canUpgrade(card));
    this.choice = {origin, mode, options, up, cost};
    this.phase = 'choice';
  }

  choose(value) {
    const choice = this.choice;
    if (this.phase !== 'choice' || !choice) return false;
    const {mode, options, origin, up, cost} = choice;
    if (origin === 'shop' && !this.canShop('remove')) return false;
    if (origin === 'event' && cost >= this.hp) return false;
    if (mode === 'new' || mode === 'relic') {
      if (!options.includes(value)) return false;
      if (mode === 'new') this.deck.push(this.makeCard(value, up));
      else this.addRelic(value);
    } else {
      const chosen = options.find(card => card.id === value);
      if (!chosen) return false;
      const index = this.deck.indexOf(chosen);
      if (mode === 'upgrade') chosen.up = true;
      if (mode === 'remove') this.deck.splice(index, 1);
      if (mode === 'transform') {
        const different = Object.values(this.pool).flat().filter(key => key !== chosen.key);
        this.deck[index] = this.makeCard(this.sample(different, 1)[0]);
      }
    }
    if (origin === 'shop') {
      this.gold -= this.removalPrice;
      this.paidRemovals++;
      this.shop.removed = true;
      this.phase = 'shop';
      this.choice = null;
    } else {
      this.hp -= cost;
      this.advance();
    }
    return true;
  }

  cancelChoice() {
    if (this.phase !== 'choice') return false;
    this.phase = this.choice.origin;
    this.choice = null;
    return true;
  }

  dropRelic(source,wave = 0,excluded = []) {
    const keys = ordinaryRelics.filter(key => !this.has(key) && !excluded.includes(key));
    if (!keys.length) return undefined;
    const roll = (source === 'shop' ? this.shopRng() : this.lootRng()) * 100;
    const [common,uncommon] = source === 'treasure' ? [[80,70,60][wave],100] : RELIC_ODDS[source];
    const rarity = roll < common ? 'common' : roll < uncommon ? 'uncommon' : 'rare';
    const eligible = keys.filter(key => relics[key].rarity === rarity);
    const fallback = ['common','uncommon','rare'].filter(tier => tier !== rarity)
      .map(tier => keys.filter(key => relics[key].rarity === tier)).find(group => group.length);
    const stock = eligible.length ? eligible : fallback;
    const rng = source === 'shop' ? this.shopRng : this.lootRng;
    return stock[Math.floor(rng() * stock.length)];
  }

  stockShop() {
    const keys = shuffled(Object.values(this.pool).flat(),this.shopRng);
    const typed = ['attack','attack','skill','skill','power'].map(type => {
      const index = keys.findIndex(key => cards[key].type === type);
      return index < 0 ? undefined : keys.splice(index,1)[0];
    });
    const stock = typed.map(key => key ?? keys.shift());
    const sale = Math.floor(this.shopRng() * stock.length);
    const price = (base,variance) => Math.round(base * (1 + (2 * this.shopRng() - 1) * variance));
    const options = stock.map((key,index) => {
      const listPrice = price(CARD_PRICES[cards[key].rarity],0.05);
      return {key,kind:'card',price:index === sale ? Math.round(listPrice / 2) : listPrice,sale:index === sale};
    });
    const reserved = [];
    for (let i = 0; i < 3; i++) {
      const key = this.dropRelic('shop',0,reserved);
      if (!key) break;
      reserved.push(key);
      options.push({key,kind:'relic',price:price(RELIC_PRICES[relics[key].rarity],0.15)});
    }
    this.shop = {options,removed:false};
  }

  get removalPrice() { return 75 + 25 * this.paidRemovals; }

  canShop(key) {
    if (!this.shop) return false;
    if (key === 'remove') return !this.shop.removed && this.gold >= this.removalPrice && this.deck.length > 1;
    const item = this.shop.options.find(offer => offer.key === key);
    return !!item && !item.sold && item.price <= this.gold && (item.kind !== 'relic' || !this.has(key));
  }

  takeWare(key) {
    if (this.phase !== 'shop' || !this.canShop(key)) return false;
    if (key === 'remove') {
      this.openChoice('shop','remove');
    } else {
      const item = this.shop.options.find(offer => offer.key === key);
      this.gold -= item.price;
      item.sold = true;
      if (item.kind === 'card') this.deck.push(this.makeCard(key));
      else this.addRelic(key);
    }
    return true;
  }

  leaveShop() {
    if (this.phase !== 'shop') return false;
    this.advance();
    return true;
  }

  randomUpgrades(count,type) {
    const eligible = this.deck.filter(card => canUpgrade(card) && (!type || cards[card.key].type === type));
    for (const card of this.sample(eligible,count)) card.up = true;
  }

  addRelic(key) {
    if (!relics[key] || this.has(key)) return false;
    this.relics.push(key);
    const hp = {heart:10,marrow:7}[key] ?? 0;
    this.maxHp += hp;
    this.hp += hp;
    if (key === 'windfall') this.gold += 150;
    if (key === 'stitches') this.randomUpgrades(2,'skill');
    if (key === 'whetstone') this.randomUpgrades(2,'attack');
    return true;
  }

  takeTreasure() {
    if (this.phase !== 'treasure') return false;
    if (this.treasure) this.addRelic(this.treasure);
    this.advance();
    return true;
  }

  heal(amount) { this.hp = Math.min(this.maxHp,this.hp + amount); }
  restAmount() { return Math.floor(this.maxHp * 0.3) + 5 * Number(this.has('bedroll')); }

  camp(rest) {
    if (this.phase !== 'camp') return false;
    if (rest) {
      this.heal(this.restAmount());
      this.advance();
    } else {
      if (!this.deck.some(canUpgrade)) return false;
      this.openChoice('camp','upgrade');
    }
    return true;
  }
}
