export const statuses = {
  cursed: {name:'Cursed', target:'card', mark:'✦', text:'This card has a 50% chance to fizzle when cast. Committed dice are spent.'},
  cardBurn: {name:'Card Burn', target:'card', mark:'♨', text:'Take 2 damage when you play this card.'},
  stunned: {name:'Stunned', target:'card', mark:'⚡', text:'Spend any die in the overlay socket to unlock this card.'},
  frozen: {name:'Frozen', target:'die', mark:'❄', text:'This die was turned into a visible 1. Reroll to clear Frozen.'},
  blind: {name:'Blind', target:'die', mark:'?', text:'Pips are hidden. If committed dice fail a socket rule, the card and dice are spent.'},
  dieBurn: {name:'Die Burn', target:'die', mark:'♨', text:'Take 2 damage each time this die is spent.'},
  ghost: {name:'Ghost', target:'die', mark:'◇', text:'Spending this die in a normal socket exhausts the card.'},
};
