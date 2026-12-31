import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = name => readFileSync(new URL('../../app_integral/src/modules/distribucion/' + name, import.meta.url), 'utf8');
const moduleBody = text => text.replace(/^import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];\s*/gm, '').replace(/export\s*\{[\s\S]*?\};?\s*$/, '');
const catalog = vm.runInNewContext(moduleBody(source('distribution-catalog.js')) + '\n({DISTRIBUTION_OBJECT_CATALOG, SPECIALIZED_DISTRIBUTION_OBJECT_CATALOG, LEGACY_AREA_CATALOG, DRAWABLE_AREA_CATALOG, getAreaPreset, getAreaCatalogItem, getCatalogItem, getElementCatalogItem})');
const geometry = vm.runInNewContext(moduleBody(source('spatial-geometry.js')) + '\n({polygonArea, polygonSelfIntersects, spatialRuleFor, spatialShapeForElement, spatialShapesIntersect, shapeBoundaryDistance})', {getElementCatalogItem: catalog.getElementCatalogItem});
const runtime = source('index.js');
const part = (start, end) => {
  const a = runtime.indexOf(start), b = runtime.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return runtime.slice(a, b);
};
const api = vm.runInNewContext([
  part('const PLAN_SCALE =', 'const TABLE_FRAME ='),
  part('const MIN_ELEMENT_METERS =', 'const HISTORY_LIMIT ='),
  part('function catalogElementSize(', 'function elementCapabilities('),
  part('function escapeText(', 'const CATALOG_ICON_BASE_URL ='),
  part('function finiteNumber(', 'function capacityOf('),
  part('function parseDistributionState(', 'function rotatePointAroundCenter('),
  '({parseDistributionState, placementMapFor, serializeProposal, serializeDistribution, catalogElementSize, elementDimensionLimits, validElementDimensions})'
].join('\n'), { ...catalog, ...geometry });
const copy = value => JSON.parse(JSON.stringify(value));
const defs = [
  ...Object.values(catalog.DISTRIBUTION_OBJECT_CATALOG),
  ...Object.values(catalog.SPECIALIZED_DISTRIBUTION_OBJECT_CATALOG),
  ...Object.values(catalog.LEGACY_AREA_CATALOG),
  ...Object.values(catalog.DRAWABLE_AREA_CATALOG)
];
const placements = Array.from({length: 8}, (_, i) => ({tableId: 'mesa_' + i, x: 123.25 + i * 25, y: 321.5 + i * 12, rotation: i * 10}));
const makeElement = (definition, i) => ({
  id: 'element_' + i,
  type: definition.type,
  ...(definition.type === 'area' ? {areaKind: Object.entries(catalog.DRAWABLE_AREA_CATALOG).find(([,v]) => v === definition)[0]} : {}),
  x: 123 + i, y: 234 + i, rotation: i,
  layer: i, locked: false, ...api.catalogElementSize(definition)
});
const allElements = defs.map(makeElement);
const makeState = (elements = allElements) => ({
  version: 1, activeProposalId: 'main',
  proposals: [{id: 'main', name: 'Principal', placements: copy(placements), elements: copy(elements)}, 
    {id: 'second', name: 'Alternativa', placements: copy(placements), elements: copy(elements)}]
});

test('all catalog defaults load together without mutating stored proposals', () => {
  assert.equal(defs.length, 56);
  const state = makeState();
  const original = copy(state);
  const loaded = copy(api.parseDistributionState(state));
  assert.deepEqual(state, original);
  for (const proposal of loaded.proposals) {
    assert.deepEqual(proposal.placements, placements);
    assert.equal(proposal.elements.length, defs.length);
    for (const [i, element] of proposal.elements.entries()) {
      for (const key of ['id','type','width','height','x','y','rotation','layer','locked']) assert.equal(element[key], allElements[i][key], key);
    }
  }
});

test('mirror and divider use catalog axis minimums, including serialized reload', () => {
  const mirror = catalog.getCatalogItem('mirror'), divider = catalog.getCatalogItem('divider');
  assert.equal(api.elementDimensionLimits(mirror).minHeightM, 0.2);
  assert.equal(api.elementDimensionLimits(divider).minHeightM, 0.4);
  const state = makeState([makeElement(mirror, 0), makeElement(divider, 1)]);
  const parsed = api.parseDistributionState(state);
  const projected = {items: placements.map(p => ({table: {id:p.tableId}, x:0, y:0}))};
  const map = api.placementMapFor(projected, parsed);
  const tableIds = placements.map(p => p.tableId);
  const serialized = api.serializeProposal('main', 'Principal', map, tableIds, parsed.proposals[0].elements);
  const reloaded = copy(api.parseDistributionState(api.serializeDistribution([serialized], 'main')));
  assert.deepEqual(reloaded.proposals[0].placements, placements);
  assert.equal(reloaded.proposals[0].elements[0].height, 6.4);
  assert.equal(reloaded.proposals[0].elements[1].height, 12.8);
});

test('strict validation still rejects invalid dimensions and geometry without changing input', () => {
  const baseline = makeState();
  const changes = [
    elements => {elements[0].height = 0;},
    elements => {elements[0].width = -1;},
    elements => {elements[0].height = 15.9;},
    elements => {elements[0].width = 961;},
    elements => {elements[0].type = 'does-not-exist';},
    elements => {elements[0].id = elements[1].id;},
    elements => {elements[0].points = [{x:0,y:0},{x:10,y:10},{x:0,y:10},{x:10,y:0}];}
  ];
  for (const change of changes) {
    const snapshot = copy(baseline);
    change(snapshot.proposals[0].elements);
    const before = copy(snapshot);
    assert.throws(() => api.parseDistributionState(snapshot), /elementos físicos no válidos/);
    assert.deepEqual(snapshot, before);
  }
});

test('shared size rules keep normal, slim and area limits consistent', () => {
  const mirror = catalog.getCatalogItem('mirror'), divider = catalog.getCatalogItem('divider'), bar = catalog.getCatalogItem('bar'), area = catalog.getAreaCatalogItem('tent');
  assert.equal(api.validElementDimensions(mirror, 32, 6.4), true);
  assert.equal(api.validElementDimensions(mirror, 32, 6.39), false);
  assert.equal(api.validElementDimensions(divider, 64, 12.8), true);
  assert.equal(api.validElementDimensions(bar, 32, 15.99), false);
  assert.equal(api.validElementDimensions(area, 960, 960), true);
  assert.equal(api.validElementDimensions(area, 961, 960), false);
});

test('every catalog type resolves spatial conflict rules against tables and every other type', () => {
  for (const item of allElements) {
    assert.ok(['conflict', 'warning', 'allow'].includes(geometry.spatialRuleFor(item, 'table')));
    for (const target of allElements) {
      assert.ok(['conflict', 'warning', 'allow'].includes(geometry.spatialRuleFor(item, target)));
    }
  }
  assert.equal(geometry.spatialRuleFor({type:'bar'}, 'table'), 'conflict');
  assert.equal(geometry.spatialRuleFor({type:'area', areaKind:'tent'}, 'table'), 'allow');
  assert.equal(geometry.spatialRuleFor({type:'bar'}, {type:'area', areaKind:'tent'}), 'allow');
  assert.equal(geometry.spatialRuleFor({type:'mirror'}, {type:'divider'}), 'conflict');
});

test('spatial rule and overlap evaluation execute together after saved data hydration', () => {
  const loaded = api.parseDistributionState(makeState());
  const bar = loaded.proposals[0].elements.find(e => e.type === 'bar');
  const shape = geometry.spatialShapeForElement(bar);
  assert.ok(shape);
  assert.equal(geometry.spatialRuleFor(bar, 'table'), 'conflict');
  assert.equal(geometry.spatialShapesIntersect(shape, {kind:'circle', x:bar.x+bar.width/2, y:bar.y+bar.height/2, radius:5}), true);
  assert.equal(geometry.spatialShapesIntersect(shape, {kind:'circle', x:bar.x+10000, y:bar.y+10000, radius:5}), false);
});
