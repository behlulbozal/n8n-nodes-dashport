import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Dashport } from '../dist/nodes/Dashport/Dashport.node.js';
import { DashportTrigger } from '../dist/nodes/Dashport/DashportTrigger.node.js';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const history = JSON.parse(read('releases.json'));
const manifest = JSON.parse(read('package.json'));

test('the package version includes an ordered upgrade history and human notes', () => {
  const notes = read('CHANGELOG.md');
  assert.equal(history.package, manifest.name);
  assert.equal(history.latest, manifest.version);
  assert.equal(history.releases.at(-1).version, manifest.version);
  for (const file of ['CHANGELOG.md','releases.json']) assert.ok(manifest.files.includes(file));
  let previous = '0.0.0';
  for (const entry of history.releases) {
    assert.match(entry.version, /^\d+\.\d+\.\d+$/);
    assert.ok(previous.localeCompare(entry.version, 'en', {numeric:true}) < 0);
    assert.ok(notes.includes('## ' + entry.version + ' · ' + entry.published_at.slice(0,10)));
    assert.ok(entry.upgrade.length && entry.summary);
    for (const field of ['added','changed','breaking','operations','parameters','upgrade']) {
      assert.ok(Array.isArray(entry[field]),field);
      assert.ok(entry[field].every(value => typeof value === 'string' && value.trim().length));
    }
    previous = entry.version;
  }
});

test('the latest upgrade instructions reference supported workflow fields and operations', () => {
  const node = new Dashport().description;
  const trigger = new DashportTrigger().description;
  assert.deepEqual(history.node_type_versions,{
    dashport:node.defaultVersion,dashportTool:node.defaultVersion,dashportTrigger:trigger.defaultVersion ?? trigger.version,
  });
  const latest = history.releases.at(-1);
  const fields = new Set(node.properties.map(field => field.name));
  for (const field of latest.parameters) assert.ok(fields.has(field),field);
  const operations = node.properties.filter(field=>field.name === 'operation')
    .flatMap(field=>field.options.map(option => field.displayOptions.show.resource[0] + '.' + option.value));
  for (const op of latest.operations) assert.ok(operations.includes(op),op);
});
