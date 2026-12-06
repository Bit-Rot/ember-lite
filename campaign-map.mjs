// Board placement and visibility adapted from Reedmark Five (see README).
export const RADIUS = 6;
export const BOSS_TURNS = [16, 32, 48];
export const CHEST_TURNS = [5, 21, 37];
export const CENTER = '0,0';

const directions = [[1,0], [1,-1], [0,-1], [-1,0], [-1,1], [0,1]];
const key = (q,r) => q + ',' + r;
const distance = (a,b = {q:0,r:0}) =>
  Math.max(Math.abs(a.q-b.q),Math.abs(a.r-b.r),Math.abs(a.q+a.r-b.q-b.r));
const neighbors = ({q,r}) => directions.map(([x,y]) => key(q+x,r+y));
export const nextBoss = map => BOSS_TURNS.find(turn => turn > map.turn);
export const bossDue = map => nextBoss(map) === map.turn + 1;
export const actAt = turn => Math.min(3,1 + Math.floor(Math.max(0,turn-1)/16));

function randomFrom(seed) {
  let value = seed >>> 0;
  return {
    pick(length) {
      value = (Math.imul(value,1664525) + 1013904223) >>> 0;
      return Math.floor(value / 4294967296 * length);
    },
    get seed() { return value; },
  };
}

function shuffle(values,random) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = random.pick(i + 1);
    [result[i],result[j]] = [result[j],result[i]];
  }
  return result;
}

export function createCampaign(seed) {
  const random = randomFrom(seed ^ 0x369dea0f);
  const tiles = [{q:0,r:0,id:CENTER,kind:'center',sector:-1,visited:true}];
  for (let sector = 0; sector < 6; sector++) {
    const [aq,ar] = directions[sector];
    const [bq,br] = directions[(sector+1)%6];
    for (let ring = 1; ring <= RADIUS; ring++) {
      for (let j = 0; j < ring; j++) {
        const q = aq*(ring-j) + bq*j;
        const r = ar*(ring-j) + br*j;
        tiles.push({id:key(q,r),q,r,sector,kind:'normal',visited:false});
      }
    }
  }
  const map = {tiles,turn:0,last:CENTER,wave:0,sectorDrops:Array(6).fill(0),dropRng:(seed ^ 0xab13ef47) >>> 0};
  let mountains = 0;
  for (const tile of shuffle(tiles.filter(tile => distance(tile) >= 2 && distance(tile) < RADIUS),random)) {
    tile.kind = 'mountain';
    if (explorationDistance(map).size !== tiles.length - mountains - 1) {
      tile.kind = 'normal';
      continue;
    }
    if (++mountains === 6) break;
  }
  if (mountains !== 6) throw new Error('Campaign cannot fit all mountains');

  const opening = shuffle(tiles.filter(tile => distance(tile) === 1),random);
  const openingEvents = 1 + random.pick(2);
  for (const tile of opening.slice(0,openingEvents)) tile.kind = 'event';
  const order = shuffle(tiles.filter(tile => tile.kind === 'normal' && distance(tile) >= 2),random);
  const paths = explorationDistance(map);
  function place(kind,count,maxDistance = Infinity) {
    for (const tile of order) {
      if (tile.kind !== 'normal' || paths.get(tile.id) > maxDistance) continue;
      tile.kind = kind;
      if (--count === 0) return;
    }
    throw new Error('Campaign cannot fit ' + kind);
  }
  place('camp',2,3);
  place('shop',1,3);
  place('elite',1,3);
  place('camp',8);
  place('shop',5);
  place('elite',11);
  place('event',28-openingEvents);
  return map;
}

export function frontier(map) {
  const adjacent = new Set(map.tiles.filter(tile => tile.visited).flatMap(neighbors));
  return new Set(map.tiles.filter(tile => adjacent.has(tile.id) && tile.kind !== 'mountain' && !tile.visited).map(tile => tile.id));
}

export function visibleTile(tile,reachable) {
  if (tile.visited) return 'cleared';
  if (tile.chest !== undefined) return 'treasure';
  return ['elite','camp','shop','mountain'].includes(tile.kind) || reachable.has(tile.id) ? tile.kind : 'unknown';
}

export function explorationDistance(map) {
  const passable = new Map(map.tiles.filter(tile => tile.kind !== 'mountain').map(tile => [tile.id,tile]));
  const queue = [...passable.values()].filter(tile => tile.visited).map(tile => tile.id);
  const result = new Map(queue.map(id => [id,0]));
  for (const id of queue) {
    for (const adjacent of neighbors(passable.get(id))) {
      if (!passable.has(adjacent) || result.has(adjacent)) continue;
      result.set(adjacent,result.get(id)+1);
      queue.push(adjacent);
    }
  }
  return result;
}

export function revealTreasureWave(map) {
  const wave = CHEST_TURNS.indexOf(map.turn + 1);
  if (wave < 0 || map.wave > wave) return;
  const random = randomFrom(map.dropRng);
  const explored = map.tiles.filter(tile => tile.visited);
  const paths = explorationDistance(map);
  const candidates = shuffle(map.tiles.filter(tile => {
    const moves = paths.get(tile.id);
    return moves >= 3 && moves <= 5 && tile.chest === undefined &&
      ['normal','event'].includes(tile.kind) && explored.every(other => distance(tile,other) >= 3);
  }),random);
  const placed = map.tiles.filter(tile => tile.chest !== undefined);
  for (let i = 0; i < 3 && candidates.length; i++) {
    const spacing = tile => placed.length ? Math.min(...placed.map(other => distance(tile,other))) : 0;
    const sharedSector = tile => Number(placed.some(other => other.sector === tile.sector));
    candidates.sort((a,b) => spacing(b)-spacing(a) || sharedSector(a)-sharedSector(b) ||
      map.sectorDrops[a.sector]-map.sectorDrops[b.sector]);
    const tile = candidates.shift();
    tile.chest = wave;
    map.sectorDrops[tile.sector]++;
    placed.push(tile);
  }
  map.wave = wave + 1;
  map.dropRng = random.seed;
}
