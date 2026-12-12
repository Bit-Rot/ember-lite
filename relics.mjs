const relic = (name,icon,rarity,text) => ({name,icon,rarity,text});

const sharedRelicSpecs = {
  chemical: relic('Chemical X','flame','rare','Dice in countdown slots count for 2 more.'),
  iron: relic('Forge Seal','fist','common','Start combat with 1 Strength.'),
  leather: relic('Cinder Wrap','wind','common','Start combat with 1 Dexterity.'),
  heart: relic('Basalt Heart','heart','rare','Gain 10 maximum and current HP.'),
  spark: relic('Ash Bell','spark','rare','Deal 3 damage to all enemies at the start of every turn.'),
  thorns: relic('Briar Clasp','blade','uncommon','Start combat with 3 Thorns.'),
  cycle: relic('Winding Key','split','uncommon','Gain 1 extra reroll every third turn.'),
  dice: relic('Kiln Die','die','uncommon','Roll 1 extra die every third turn.'),
  bulwark: relic('Doorplate','shield','common','Start combat with 5 Block.'),
  balm: relic('Mallow Salve','heart','common','Heal 2 HP at the start of combat.'),
  bramble: relic('Bramble Cuff','blade','common','Start combat with 2 Thorns.'),
  volley: relic('Flash Powder','spark','uncommon','Deal 4 damage to all enemies at combat opening.'),
  scales: relic('Tin Scales','shield','uncommon','Start combat with 2 Plating. Gain Block equal to Plating each turn. Lose 1 Plating per enemy hit that costs HP.'),
  hush: relic('Mute Chime','wind','common','Apply 1 Weak to all enemies at combat opening.'),
  fracture: relic('Glass Awl','sap','common','Apply 1 Vulnerable to all enemies at combat opening.'),
  footing: relic('Creekstone','wind','common','Start combat with 1 Dexterity.'),
  tendon: relic('Drawspring','fist','common','Start combat with 1 Strength.'),
  opening: relic('Knucklebone','die','uncommon','Roll 1 extra die on the first turn of combat.'),
  polish: relic('Sun Polish','spark','rare','Temporarily upgrade the first hand of each combat.'),
  rhythm: relic('Triplet Drum','die','uncommon','Roll 1 extra die every third turn.'),
  patience: relic('Stillwater Bowl','die','uncommon','Roll 1 extra die after a turn without an attack.'),
  ricochet: relic('Skipping Flint','blade','uncommon','Every third attack played in one turn deals 3 damage to a random living enemy.'),
  reserve: relic('Dice Satchel','deck','rare','Carry all unused dice into the next turn with their pips. Their statuses clear.'),
  marrow: relic('Marrow Seed','heart','uncommon','Gain 7 maximum and current HP.'),
  stitches: relic('Silverspun Thread','split','common','Upgrade two random eligible skills on pickup.'),
  whetstone: relic('Emery Wheel','blade','common','Upgrade two random eligible attacks on pickup.'),
  windfall: relic('Bailiff’s Purse','relic','rare','Gain 150 gold on pickup.'),
  bounty: relic('Tally Bead','relic','common','Gain 5 extra gold on normal and elite wins.'),
  bedroll: relic('Wool Roll','flame','common','Heal 5 extra HP when resting at a campfire.'),
};

export const relics = {
  ...sharedRelicSpecs,
  emberCore: relic('Ember Core','die','boss','Roll 1 extra die in every opening roll.'),
  forgeCore: relic('Forge Core','die','boss','Roll 1 extra die in every opening roll.'),
};

export const ordinaryRelics = Object.keys(sharedRelicSpecs);
