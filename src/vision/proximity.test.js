import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyProximity,
  countTargetClasses,
  deriveV2XStatus,
  processDetections,
} from './proximity.js';

test('classifyProximity evaluates area thresholds accurately', () => {
  // At criticalAreaPct = 15:
  // cautionAreaPct = max(3, 15 * 0.48) = 7.2
  // criticalHeightPct = min(82, max(38, 15 * 3.1)) = 46.5
  // cautionHeightPct = min(65, max(24, 7.2 * 3.1)) = 24
  assert.equal(classifyProximity(15, 20, 15), 'critical');
  assert.equal(classifyProximity(18.5, 10, 15), 'critical');
  assert.equal(classifyProximity(7.2, 10, 15), 'caution');
  assert.equal(classifyProximity(10, 15, 15), 'caution');
  assert.equal(classifyProximity(7.1, 23.9, 15), 'safe');
});

test('classifyProximity evaluates height thresholds for tall narrow objects', () => {
  // Tall pedestrian with small area (e.g. 6% area, 47% height at 15% threshold)
  assert.equal(classifyProximity(6, 47, 15), 'critical');
  // Medium-height pedestrian (4% area, 25% height at 15% threshold)
  assert.equal(classifyProximity(4, 25, 15), 'caution');
  // Respects 82% cap on criticalHeightPct when criticalAreaPct is high (30%)
  assert.equal(classifyProximity(5, 82, 30), 'critical');
});

test('processDetections filters target classes, computes ratios, and sorts by risk', () => {
  const raw = [
    { class: 'bicycle', score: 0.91, bbox: [10, 10, 100, 100] },
    { class: 'car', score: 0.85, bbox: [100, 200, 200, 100] }, // area: 20000 / 921600 = 2.17% -> safe
    { class: 'person', score: 0.78, bbox: [300, 50, 120, 400] }, // height: 400 / 720 = 55.56% -> critical
    { class: 'truck', score: 0.88, bbox: [500, 150, 320, 250] }, // area: 80000 / 921600 = 8.68% -> caution
  ];

  const filtered = processDetections(raw, 1280, 720, {
    proximityThresholdPct: 15,
    targetClassesOnly: true,
  });

  assert.equal(filtered.length, 3);
  assert.deepEqual(
    filtered.map((d) => [d.class, d.proximity]),
    [
      ['person', 'critical'],
      ['truck', 'caution'],
      ['car', 'safe'],
    ]
  );
  assert.ok(Math.abs(filtered[0].heightPct - 55.5555) < 0.01);
  assert.ok(Math.abs(filtered[1].areaPct - 8.6805) < 0.01);

  const unfiltered = processDetections(raw, 1280, 720, {
    proximityThresholdPct: 15,
    targetClassesOnly: false,
  });
  assert.equal(unfiltered.length, 4);
  assert.ok(unfiltered.some((d) => d.class === 'bicycle'));
});

test('processDetections handles zero frame dimensions safely', () => {
  const result = processDetections(
    [{ class: 'car', score: 0.9, bbox: [0, 0, 100, 100] }],
    0,
    0,
    { proximityThresholdPct: 15, targetClassesOnly: true }
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].areaPct, 0);
  assert.equal(result[0].heightPct, 0);
  assert.equal(result[0].proximity, 'safe');
});

test('deriveV2XStatus returns standby, clear, caution, and critical states', () => {
  assert.equal(deriveV2XStatus([], 'idle').level, 'standby');

  const clearEmpty = deriveV2XStatus([], 'webcam');
  assert.equal(clearEmpty.level, 'clear');
  assert.equal(clearEmpty.primaryThreat, null);

  const safeOnly = [
    { class: 'car', score: 0.8, areaPct: 3.2, heightPct: 12, proximity: 'safe' },
  ];
  const clearWithTrack = deriveV2XStatus(safeOnly, 'video');
  assert.equal(clearWithTrack.level, 'clear');
  assert.match(clearWithTrack.detail, /1 tracked object /);

  const withCaution = [
    { class: 'truck', score: 0.88, areaPct: 9.1, heightPct: 30, proximity: 'caution' },
    ...safeOnly,
  ];
  const cautionStatus = deriveV2XStatus(withCaution, 'video');
  assert.equal(cautionStatus.level, 'caution');
  assert.equal(cautionStatus.primaryThreat.class, 'truck');

  const withCritical = [
    { class: 'person', score: 0.94, areaPct: 16.4, heightPct: 58, proximity: 'critical' },
    ...withCaution,
  ];
  const criticalStatus = deriveV2XStatus(withCritical, 'webcam');
  assert.equal(criticalStatus.level, 'critical');
  assert.equal(criticalStatus.primaryThreat.class, 'person');
  assert.match(criticalStatus.detail, /PERSON \(94% conf\)/);
});

test('countTargetClasses counts only the four V2X target classes', () => {
  const counts = countTargetClasses([
    { class: 'car' },
    { class: 'car' },
    { class: 'truck' },
    { class: 'person' },
    { class: 'bicycle' },
  ]);
  assert.deepEqual(counts, {
    car: 2,
    truck: 1,
    motorcycle: 0,
    person: 1,
  });
});
