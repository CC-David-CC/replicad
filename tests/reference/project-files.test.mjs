import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sameProject, checkSelection, writeDestination} from '../../project-files.mjs';

const guest = {storage:'temporary'};
const bound = {sha256:'digest', version:'digest', acceptedRevision:'file.1'};

test('an unchanged guest selection must match both identity and bytes', () => {
  assert.ok(sameProject(guest, {...bound}, bound));
  checkSelection(guest, bound, {...bound});
  for (const current of [
    {...bound, acceptedRevision:'other.1'},
    {...bound, acceptedRevision:'file.3'},
    {...bound, acceptedRevision:undefined},
    {...bound, version:'changed', sha256:'changed'}
  ]) {
    assert.equal(sameProject(guest, current, bound), false);
    assert.throws(() => checkSelection(guest, current, bound), /changed after/);
  }
  assert.throws(() => checkSelection(guest, bound, {sha256:'digest'}), /changed after/);
});

test('the observed destination revision survives asynchronous project and model writes', async () => {
  for (const path of ['/Test.replicad.json', '/Test.stl', '/Test.step']) {
    let current = {...bound};
    const files = {async write(destination, data, expected, options) {
      assert.equal(path, destination);
      await Promise.resolve();
      if (expected !== current.version || options.previousRevision !== current.acceptedRevision) {
        throw Error('Stale target');
      }
      return data;
    }};
    const context = {...guest,files};
    assert.equal(await writeDestination(context, path, 'valid', bound), 'valid');
    const pending = writeDestination(context, path, 'stale', bound);
    current = {...bound, acceptedRevision:'replacement.1'};
    await assert.rejects(pending, /Stale target/);
    assert.throws(() => writeDestination(context, path, 'missing', {version:'digest'}), /cannot be verified/);
  }
});

test('new destinations require absence and signed-in saves retain mirror versions', () => {
  const files = {write:(...args) => args};
  const signed = {storage:'mirror', files};
  const file = {sha256:'digest', version:'mirror-1'};
  assert.ok(sameProject(signed, file, {...file}));
  assert.equal(sameProject(signed, file, {...file, version:'mirror-2'}), false);
  checkSelection(signed, file, {sha256:'digest'});
  assert.throws(() => checkSelection(signed, file, {sha256:'new'}), /changed after/);
  assert.deepEqual(writeDestination(signed, '/a', 'body', file), ['/a','body','mirror-1']);
  assert.deepEqual(writeDestination({...guest,files}, '/b', 'body', null), ['/b','body',null]);
});
