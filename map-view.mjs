import {CENTER,frontier,visibleTile} from './campaign-map.mjs';

// Board artwork and presentation from Reedmark Five. See README for the source revision.
const labels = {
  normal:'Combat', elite:'Elite', camp:'Campfire', shop:'Shop', event:'Event',
  treasure:'Treasure', mountain:'Mountain', unknown:'Unrevealed', cleared:'Cleared',
};
const landmarks = {normal:'fight', elite:'elite', camp:'camp', shop:'shop', treasure:'chest', mountain:'mountain'};

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function button(className, label, ...children) {
  const node = element('button',className,...children);
  node.type = 'button';
  node.setAttribute('aria-label',label);
  return node;
}

function landmark(kind) {
  if (kind === 'event') {
    const mark = element('span','map-landmark map-question','?');
    mark.setAttribute('aria-hidden','true');
    return mark;
  }
  const image = element('img','map-landmark');
  image.src = './assets/map/' + landmarks[kind] + '.webp';
  image.alt = '';
  image.draggable = false;
  return image;
}

const x = ({q,r}) => Math.sqrt(3) * (q + r / 2);
const y = ({r}) => 1.5 * r;

function enableMousePan(viewport) {
  let pan;
  let suppressClick = false;
  viewport.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    suppressClick = false;
    pan = {id:event.pointerId,x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop,moved:false};
  });
  viewport.addEventListener('pointermove', event => {
    if (pan?.id !== event.pointerId || !event.buttons) return;
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (!pan.moved && Math.hypot(dx,dy) < 6) return;
    if (!pan.moved) viewport.setPointerCapture(event.pointerId);
    pan.moved = true;
    suppressClick = true;
    viewport.scrollLeft = pan.left - dx;
    viewport.scrollTop = pan.top - dy;
  });
  viewport.addEventListener('pointerup', () => { pan = undefined; });
  viewport.addEventListener('pointercancel', () => { pan = undefined; suppressClick = false; });
  viewport.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.stopPropagation();
    event.preventDefault();
  },true);
}

export function showCampaignMap(room,{map,bossReady,bossDeadline}) {
  const heading = element('h1','',bossReady ? 'Boss this turn' : 'Campaign map');
  heading.tabIndex = -1;
  const summary = element('div','',heading,element('span','campaign-timer',
    bossReady ? 'Unclaimed treasure will disappear.' : 'Boss in ' + (bossDeadline - map.turn) + ' turns'));
  if (!bossReady) summary.append(element('p','campaign-path-hint','Explore a gold-edged hex.'));

  const zoomOut = button('subtle','Zoom out','−');
  const zoomIn = button('subtle','Zoom in','+');
  const recenter = button('subtle','Center on your position','Recenter');
  const controls = element('div','campaign-controls',zoomOut,zoomIn,recenter);
  if (bossReady) {
    const boss = button('control control--primary','Face the boss','Face the boss');
    Object.assign(boss.dataset,{action:'boss',value:''});
    controls.append(boss);
  }

  const board = element('div','campaign-board');
  const viewport = element('div','campaign-viewport',board);
  const reachable = frontier(map);
  const cells = map.tiles.map(tile => {
    const kind = visibleTile(tile,reachable);
    const start = tile.id === CENTER;
    const current = tile.id === map.last;
    const marker = element('span','hex-marker');
    marker.setAttribute('aria-hidden','true');
    if (start) {
      marker.append(element('span','hex-start-name','Start'),element('span','hex-start-state','Cleared'));
    } else if (kind === 'cleared') {
      marker.textContent = '✓';
    } else if (kind !== 'unknown') {
      marker.append(landmark(kind));
    }
    const name = start ? 'Start, already explored' : kind === 'mountain' ? 'Mountain, impassable' : labels[kind];
    const label = name + ' at ' + tile.id.replace(',',', ') + (current ? ', your position' : '');
    const active = !bossReady && reachable.has(tile.id);
    const cell = active ? button('campaign-hex','Explore ' + label,marker) : element('span','campaign-hex',marker);
    Object.assign(cell.dataset,{tile:tile.id,kind});
    if (start) cell.dataset.start = 'true';
    if (current) cell.dataset.current = 'true';
    if (active) {
      Object.assign(cell.dataset,{action:'explore',value:tile.id,reachable:'true'});
    } else {
      cell.setAttribute('role','img');
      cell.setAttribute('aria-label',label);
    }
    cell.title = name;
    board.append(cell);
    return {tile,cell};
  });

  const extent = Math.max(...map.tiles.map(tile => Math.abs(x(tile))));
  const vertical = Math.max(...map.tiles.map(tile => Math.abs(y(tile))));
  const position = map.tiles.find(tile => tile.id === map.last);
  let zoom = 31;
  const width = () => Math.max(viewport.clientWidth,(extent * 2 + 4) * zoom);
  const height = () => Math.max(viewport.clientHeight,(vertical * 2 + 4) * zoom);
  function layout() {
    const centerX = width() / 2;
    const centerY = height() / 2;
    board.style.width = width() + 'px';
    board.style.height = height() + 'px';
    board.style.setProperty('--hex-size',(zoom * 2) + 'px');
    for (const {cell,tile} of cells) {
      cell.style.left = centerX + x(tile) * zoom + 'px';
      cell.style.top = centerY + y(tile) * zoom + 'px';
    }
    zoomIn.disabled = zoom >= 47;
    zoomOut.disabled = zoom <= 13;
  }
  function center() {
    viewport.scrollLeft = width() / 2 + x(position) * zoom - viewport.clientWidth / 2;
    viewport.scrollTop = height() / 2 + y(position) * zoom - viewport.clientHeight / 2;
  }
  function resize(delta) {
    const fractionX = (viewport.scrollLeft + viewport.clientWidth / 2) / width();
    const fractionY = (viewport.scrollTop + viewport.clientHeight / 2) / height();
    zoom = Math.max(13,Math.min(47,zoom + delta));
    layout();
    viewport.scrollLeft = width() * fractionX - viewport.clientWidth / 2;
    viewport.scrollTop = height() * fractionY - viewport.clientHeight / 2;
  }
  zoomOut.addEventListener('click',() => resize(-6));
  zoomIn.addEventListener('click',() => resize(6));
  recenter.addEventListener('click',center);
  enableMousePan(viewport);

  const legend = element('div','campaign-legend',...['normal','elite','event','camp','shop','treasure','mountain'].map(kind =>
    element('span','',landmark(kind),labels[kind])));
  const panel = element('section','campaign-panel',element('div','campaign-heading',summary,controls),viewport,legend);
  panel.setAttribute('aria-label','Exploration map');
  room.replaceChildren(element('div','campaign-overlay',panel));
  const fit = () => { layout(); center(); };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(panel);
  return () => observer.disconnect();
}
