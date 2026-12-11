import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {eldritchEncounters, eldritchFoes} from '../eldritch-catalogue.mjs';
import {compileCatalogue, renderCatalogue} from '../tools/build-enemies.mjs';

const source = () => JSON.parse(readFileSync(new URL('../content/enemies.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));

test('the game module matches the editable catalogue and its encounter order', () => {
  const compiled = compileCatalogue(source());
  assert.deepEqual(compiled.foes,eldritchFoes);
  assert.deepEqual(compiled.encounters,eldritchEncounters);
  assert.deepEqual(Object.keys(compiled.encounters),Object.keys(eldritchEncounters));
  const module = readFileSync(new URL('../eldritch-catalogue.mjs',import.meta.url),'utf8').replace(/\r\n/g,'\n');
  assert.equal(renderCatalogue(compiled),module,'Regenerate using node tools/build-enemies.mjs');
});

test('compiling an edit preserves move order and separates authoring notes from combat rules', () => {
  const data = source();
  const enemy = data.enemies[0];
  enemy.notes = 'Keep the opening defensive.';
  enemy.moves = [
    {id:'prepare',label:'Prepare',block:9,notes:'A setup turn.'},
    {id:'strike',label:'Strike',damage:7,times:2},
  ];
  const compiled = compileCatalogue(data);
  assert.equal(compiled.foes[enemy.id].notes,undefined);
  assert.deepEqual(compiled.foes[enemy.id].moves,[
    {label:'Prepare',block:9},
    {label:'Strike',damage:7,times:2},
  ]);
});

test('invalid content identifies the failing enemy, move, or encounter', () => {
  const data = source();
  const enemy = data.enemies[0];
  const move = enemy.moves[0];
  move.effects = [['unknown-effect',1]];
  assert.throws(() => compileCatalogue(data),new RegExp(enemy.id + '\\.moves\\.' + move.id + '\\.effects'));
  delete move.effects;
  enemy.moves.push({...move});
  assert.throws(() => compileCatalogue(data),/duplicate ID/);
  enemy.moves.pop();
  const encounter = data.encounters[0];
  encounter.enemies = ['missing-enemy'];
  assert.throws(() => compileCatalogue(data),new RegExp(encounter.id + '\\.enemies: unknown enemy missing-enemy'));
});
