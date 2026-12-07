import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync('app_integral/src/services/rsvp-admin.js','utf8');
const helpers = source.slice(source.indexOf('function isReleasedRsvpGuest('),source.indexOf('function canonicalCopy('));
const sandbox = { guestStatus: guest => String(guest.status || '').trim().toLowerCase() };
vm.createContext(sandbox);
vm.runInContext(helpers + '\nthis.eligible = isReleasedRsvpGuest; this.release = withoutRsvpLink;',sandbox);
const { eligible, release } = sandbox;
test('deleting a couple RSVP releases canonical and administrative links without removing either guest or seats',()=>{
  const guests = [
    {id:'a',name:'A',status:'confirmed',rsvpResponseId:'r1',tableId:'t1',seatNumber:1,notes:'Manual\n[RSVP] test'},
    {id:'b',name:'B',status:'confirmed',tableId:'t1',seatNumber:2,notes:'Keep'},
    {id:'c',name:'C',status:'confirmed',rsvpResponseId:'r2',tableId:'t2',seatNumber:3},
    {id:'d',status:'confirmed',tableId:'t3'}
  ];
  const ids = new Set(['a','b','c']);
  const next = guests.map(g=>eligible(g,'r1',ids) ? release(g,'r1','confirmed',ids.has(g.id)) : g);
  assert.equal(next.length,4);
  assert.equal(next[0].status,'pending');
  assert.equal(next[1].status,'pending');
  assert.equal(next[0].rsvpResponseId,undefined);
  assert.equal(next[0].notes,'Manual');
  assert.equal(next[1].notes,'Keep');
  assert.equal(next[0].tableId,'t1');
  assert.equal(next[1].seatNumber,2);
  assert.equal(next[2],guests[2]);
  assert.equal(next[3],guests[3]);
  assert.equal(guests[0].rsvpResponseId,'r1');
  assert.equal(guests[0].status,'confirmed');
  const reloaded = JSON.parse(JSON.stringify(next));
  assert.equal(reloaded[0].status,'pending');
  assert.equal(reloaded[1].status,'pending');
});
test('preserve another active administrative link and an independently changed status',()=>{
  assert.equal(eligible({id:'a',rsvpResponseId:'r1'},'r1',new Set(['a']),new Set(['a'])),false);
  const guest = {id:'b',status:'declined',rsvpResponseId:'r1',seatId:'s1'};
  const result = release(guest,'r1','confirmed');
  assert.equal(result.status,'declined');
  assert.equal(result.seatId,'s1');
  assert.equal(result.rsvpResponseId,undefined);
});
test('selector skips obsolete management records',()=>{
  const controller = readFileSync('app_integral/src/modules/invitados/rsvp-controller.js','utf8');
  assert.ok(controller.includes('responseId === currentResponseId || !existingResponses.has(responseId)'));
});
