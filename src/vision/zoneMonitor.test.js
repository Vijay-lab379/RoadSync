import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ZONE_STATES,
  createZoneMonitor,
  doesBboxOverlapZone,
  resolveZoneRect,
} from './zoneMonitor.js';

function makeTrack(trackId, cls, bbox, missedFrames = 0) {
  return {
    trackId,
    class: cls,
    bbox,
    missedFrames,
  };
}

test('resolveZoneRect and doesBboxOverlapZone compute pixel overlap accurately', () => {
  const zoneRect = resolveZoneRect(
    { x: 0.25, y: 0.5, width: 0.5, height: 0.5 },
    1000,
    800
  );
  assert.deepEqual(zoneRect, { x: 250, y: 400, width: 500, height: 400 });

  // Outside left
  assert.equal(doesBboxOverlapZone([100, 450, 100, 100], zoneRect), false);
  // Touching edge only (zero area)
  assert.equal(doesBboxOverlapZone([150, 450, 100, 100], zoneRect), false);
  // Overlapping
  assert.equal(doesBboxOverlapZone([200, 450, 100, 100], zoneRect), true);
  // Respects minOverlapRatio (50% of 100x100 = 5000px^2; here overlap is 50x100 = 5000px^2)
  assert.equal(doesBboxOverlapZone([200, 450, 100, 100], zoneRect, 0.5), true);
  assert.equal(doesBboxOverlapZone([200, 450, 100, 100], zoneRect, 0.6), false);
});

test('tracks entering and leaving monitored zone and resets dwell time on exit', () => {
  const monitor = createZoneMonitor({
    zone: { x: 0.25, y: 0.5, width: 0.5, height: 0.5 },
    observingMs: 2000,
    buildupMs: 5000,
  });

  // Outside zone initially
  const t0 = monitor.update([makeTrack('track-1', 'car', [50, 50, 100, 80])], {
    timestamp: 1000,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(t0.occupantCount, 0);
  assert.equal(t0.state, ZONE_STATES.NORMAL);

  // Enters zone at t = 2000
  const t1 = monitor.update([makeTrack('track-1', 'car', [300, 450, 100, 80])], {
    timestamp: 2000,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(t1.occupantCount, 1);
  assert.equal(t1.maxDwellMs, 0);
  assert.equal(t1.state, ZONE_STATES.NORMAL);

  // Still in zone at t = 4200 (dwell = 2200ms >= 2000ms) -> OBSERVING
  const t2 = monitor.update([makeTrack('track-1', 'car', [310, 450, 100, 80])], {
    timestamp: 4200,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(t2.maxDwellMs, 2200);
  assert.equal(t2.state, ZONE_STATES.OBSERVING);

  // Leaves zone at t = 5000 -> occupant cleared, state returns to NORMAL
  const t3 = monitor.update([makeTrack('track-1', 'car', [50, 50, 100, 80])], {
    timestamp: 5000,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(t3.occupantCount, 0);
  assert.equal(t3.maxDwellMs, 0);
  assert.equal(t3.state, ZONE_STATES.NORMAL);

  // Re-enters at t = 6000 -> dwell restarts from 0
  const t4 = monitor.update([makeTrack('track-1', 'car', [300, 450, 100, 80])], {
    timestamp: 6000,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(t4.occupantCount, 1);
  assert.equal(t4.maxDwellMs, 0);
  assert.equal(t4.state, ZONE_STATES.NORMAL);
});

test('transitions NORMAL -> OBSERVING -> POTENTIAL_BUILDUP via dwell-time thresholds', () => {
  const monitor = createZoneMonitor({
    zone: { x: 0.2, y: 0.4, width: 0.6, height: 0.5 },
    observingMs: 2000,
    buildupMs: 5000,
    buildupMinObjects: 2,
  });

  // t = 0: single car enters
  const s0 = monitor.update([makeTrack('track-1', 'car', [300, 400, 120, 80])], {
    timestamp: 0,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(s0.state, ZONE_STATES.NORMAL);

  // t = 1999: just below observingMs
  const s1 = monitor.update([makeTrack('track-1', 'car', [300, 400, 120, 80])], {
    timestamp: 1999,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(s1.state, ZONE_STATES.NORMAL);

  // t = 2000: reaches observingMs
  const s2 = monitor.update([makeTrack('track-1', 'car', [300, 400, 120, 80])], {
    timestamp: 2000,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(s2.state, ZONE_STATES.OBSERVING);

  // t = 5000: reaches buildupMs
  const s3 = monitor.update([makeTrack('track-1', 'car', [300, 400, 120, 80])], {
    timestamp: 5000,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(s3.maxDwellMs, 5000);
  assert.equal(s3.state, ZONE_STATES.POTENTIAL_BUILDUP);
});

test('triggers POTENTIAL_BUILDUP when multiple objects occupy zone past observingMs', () => {
  const monitor = createZoneMonitor({
    zone: { x: 0.2, y: 0.4, width: 0.6, height: 0.5 },
    observingMs: 2000,
    buildupMs: 5000,
    buildupMinObjects: 2,
  });

  monitor.update(
    [
      makeTrack('track-1', 'car', [250, 400, 100, 80]),
      makeTrack('track-2', 'truck', [450, 420, 140, 100]),
    ],
    { timestamp: 1000, frameWidth: 1000, frameHeight: 800 }
  );

  // At t = 3100 (2100ms dwell < 5000ms buildupMs, but 2 occupants >= buildupMinObjects)
  const res = monitor.update(
    [
      makeTrack('track-1', 'car', [250, 400, 100, 80]),
      makeTrack('track-2', 'truck', [450, 420, 140, 100]),
    ],
    { timestamp: 3100, frameWidth: 1000, frameHeight: 800 }
  );
  assert.equal(res.occupantCount, 2);
  assert.equal(res.state, ZONE_STATES.POTENTIAL_BUILDUP);
});

test('handles empty tracks, temporarily missed tracks, and explicit reset', () => {
  const monitor = createZoneMonitor({
    zone: { x: 0.2, y: 0.4, width: 0.6, height: 0.5 },
    observingMs: 2000,
    buildupMs: 5000,
  });

  monitor.update([makeTrack('track-1', 'car', [300, 400, 120, 80])], {
    timestamp: 1000,
    frameWidth: 1000,
    frameHeight: 800,
  });

  // Track temporarily missed (missedFrames = 1) -> entry preserved
  const missed = monitor.update([makeTrack('track-1', 'car', [300, 400, 120, 80], 1)], {
    timestamp: 2500,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(missed.occupantCount, 1);

  // Empty tracks (expired) -> entry removed
  const empty = monitor.update([], {
    timestamp: 3000,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(empty.occupantCount, 0);
  assert.equal(empty.state, ZONE_STATES.NORMAL);

  // Re-add and test explicit reset()
  monitor.update([makeTrack('track-2', 'car', [300, 400, 120, 80])], {
    timestamp: 4000,
    frameWidth: 1000,
    frameHeight: 800,
  });
  monitor.reset();
  const afterReset = monitor.update([], {
    timestamp: 4100,
    frameWidth: 1000,
    frameHeight: 800,
  });
  assert.equal(afterReset.occupantCount, 0);
  assert.equal(afterReset.state, ZONE_STATES.NORMAL);
});
