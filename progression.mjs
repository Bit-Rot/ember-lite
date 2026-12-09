const FIGHT_XP = [
  {normal:40, elite:65, boss:105},
  {normal:60, elite:90, boss:155},
  {normal:80, elite:115, boss:0},
];
const LEVEL_GROWTH = 1.0253678;

const PERCENT_STEPS = [0,20,40,60,80,100];
const CHARGE_STEPS = [0,2,4,6,8,10];
export const progressionOptions = {
  growth:{label:'Growth', steps:PERCENT_STEPS, unit:'%'},
  skips:{label:'Skips', steps:CHARGE_STEPS},
  infiniteSkips:{label:'Infinite Skips', steps:[false,true], checkbox:true},
  rerolls:{label:'Rerolls', steps:CHARGE_STEPS},
  bans:{label:'Bans', steps:CHARGE_STEPS},
  maxHpBonus:{label:'Additional Max HP', steps:[0,5,10,15,20,25]},
  handSizeBonus:{label:'Additional Hand Slots', steps:[0,1,2]},
  victoryHeal:{label:'HP gained after combat', steps:[0,2,4,6]},
  goldGain:{label:'Gold Gain', steps:PERCENT_STEPS, unit:'%'},
};

export function normalizeProgression(settings) {
  return Object.fromEntries(Object.entries(progressionOptions).map(([key,{steps}]) => [
    key, steps.includes(settings?.[key]) ? settings[key] : steps[0],
  ]));
}

export function stepProgression(settings, key, direction) {
  if (!Object.hasOwn(progressionOptions,key) || ![-1,1].includes(direction)) return false;
  const {steps,checkbox} = progressionOptions[key];
  if (checkbox) return false;
  const next = steps[steps.indexOf(settings[key]) + direction];
  if (next === undefined) return false;
  settings[key] = next;
  return true;
}

export function combatGold(base, bonus) {
  return base + Math.round(base * bonus / 100);
}

export function xpToNextLevel(level) {
  return Math.round(5 + 10 * (LEVEL_GROWTH ** (level - 1) - 1) / (LEVEL_GROWTH - 1));
}

export function fightXp(act, kind, growth = 0) {
  const base = FIGHT_XP[act - 1][kind === 'event' ? 'normal' : kind];
  return base + Math.ceil(base * growth / 100);
}

export function cardRarityWeights(rare, uncommon, offset, luck) {
  const rareEnd = Math.max(0, Math.min(100, rare + offset));
  const uncommonEnd = Math.max(rareEnd, Math.min(100, rare + offset + uncommon));
  const multiplier = 1 + luck / 100;
  return {rare:rareEnd * multiplier, uncommon:(uncommonEnd - rareEnd) * multiplier, common:100 - uncommonEnd};
}
