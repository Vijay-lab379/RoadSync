import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCentroid, createCentroidTracker } from './tracker.js';

function makeDetection(cls, bbox, score = 0.9) {
  return {
    id: `${cls}-${bbox[0]}`,
    class: cls,
    score,
    bbox,
    areaPct: 5,
    heightPct: 15,
    proximity: 'safe',
  };
}

test('computeCentroid returns center of bounding box', () => {
  assert.deepEqual(computeCentroid([100, 200, 80, 40]), { x: 140, y: 220 });
});

test('tracks a single object across consecutive frames with timestamps', () => {
  const tracker = createCentroidTracker({ maxCentroidDistance: 50, maxMissedFrames: 2 });

  const f1 = tracker.update([makeDetection('car', [100, 100, 80, 60])], {
    timestamp: 1000,
    frameWidth: 1280,
    frameHeight: 720,
  });
  assert.equal(f1.trackedDetections.length, 1);
  assert.equal(f1.trackedDetections[0].trackId, 'track-1');
  assert.equal(f1.trackedDetections[0].firstSeenAt, 1000);
  assert.equal(f1.trackedDetections[0].lastSeenAt, 1000);
  assert.equal(f1.trackedDetections[0].trackAgeMs, 0);

  // Moved slightly within maxCentroidDistance
  const f2 = tracker.update([makeDetection('car', [115, 105, 80, 60])], {
    timestamp: 1500,
    frameWidth: 1280,
    frameHeight: 720,
  });
  assert.equal(f2.trackedDetections[0].trackId, 'track-1');
  assert.equal(f2.trackedDetections[0].firstSeenAt, 1000);
  assert.equal(f2.trackedDetections[0].lastSeenAt, 1500);
  assert.equal(f2.trackedDetections[0].trackAgeMs, 500);
});

test('tracks multiple objects without duplicate or swapped track IDs', () => {
  const tracker = createCentroidTracker({ maxCentroidDistance: 60, maxMissedFrames: 3 });

  const f1 = tracker.update(
    [
      makeDetection('car', [100, 100, 80, 60]),
      makeDetection('person', [400, 200, 40, 120]),
      makeDetection('car', [700, 300, 100, 70]),
    ],
    { timestamp: 1000, frameWidth: 1280, frameHeight: 720 }
  );

  assert.deepEqual(
    f1.trackedDetections.map((d) => d.trackId),
    ['track-1', 'track-2', 'track-3']
  );

  // Reverse input order in frame 2 — IDs must still match by shortest centroid distance
  const f2 = tracker.update(
    [
      makeDetection('car', [710, 305, 100, 70]),
      makeDetection('person', [405, 205, 40, 120]),
      makeDetection('car', [110, 102, 80, 60]),
    ],
    { timestamp: 1100, frameWidth: 1280, frameHeight: 720 }
  );

  assert.deepEqual(
    f2.trackedDetections.map((d) => d.trackId),
    ['track-3', 'track-2', 'track-1']
  );
  assert.equal(tracker.getTracks().length, 3);
});

test('handles temporarily missed detections within tolerance', () => {
  const tracker = createCentroidTracker({ maxCentroidDistance: 60, maxMissedFrames: 2 });

  tracker.update([makeDetection('truck', [200, 200, 120, 90])], {
    timestamp: 1000,
    frameWidth: 1280,
    frameHeight: 720,
  });

  // Missed frame 1
  const missed1 = tracker.update([], {
    timestamp: 1100,
    frameWidth: 1280,
    frameHeight: 720,
  });
  assert.equal(missed1.trackedDetections.length, 0);
  assert.equal(missed1.tracks.length, 1);
  assert.equal(missed1.tracks[0].missedFrames, 1);
  assert.equal(missed1.expiredTrackIds.length, 0);

  // Missed frame 2 (still within maxMissedFrames = 2)
  const missed2 = tracker.update([], {
    timestamp: 1200,
    frameWidth: 1280,
    frameHeight: 720,
  });
  assert.equal(missed2.tracks.length, 1);
  assert.equal(missed2.tracks[0].missedFrames, 2);

  // Reappears on next frame -> retains track-1 and firstSeenAt = 1000
  const recovered = tracker.update([makeDetection('truck', [212, 206, 120, 90])], {
    timestamp: 1300,
    frameWidth: 1280,
    frameHeight: 720,
  });
  assert.equal(recovered.trackedDetections.length, 1);
  assert.equal(recovered.trackedDetections[0].trackId, 'track-1');
  assert.equal(recovered.trackedDetections[0].firstSeenAt, 1000);
  assert.equal(recovered.trackedDetections[0].lastSeenAt, 1300);
});

test('expires stale tracks after exceeding maxMissedFrames', () => {
  const tracker = createCentroidTracker({ maxCentroidDistance: 60, maxMissedFrames: 2 });

  tracker.update([makeDetection('car', [100, 100, 80, 60])], {
    timestamp: 1000,
    frameWidth: 1280,
    frameHeight: 720,
  });

  tracker.update([], { timestamp: 1100, frameWidth: 1280, frameHeight: 720 }); // missed 1
  tracker.update([], { timestamp: 1200, frameWidth: 1280, frameHeight: 720 }); // missed 2
  const expired = tracker.update([], {
    timestamp: 1300,
    frameWidth: 1280,
    frameHeight: 720,
  }); // missed 3 > 2

  assert.deepEqual(expired.expiredTrackIds, ['track-1']);
  assert.equal(expired.tracks.length, 0);

  // New detection at same spot gets a new trackId
  const next = tracker.update([makeDetection('car', [100, 100, 80, 60])], {
    timestamp: 1400,
    frameWidth: 1280,
    frameHeight: 720,
  });
  assert.equal(next.trackedDetections[0].trackId, 'track-2');
});

test('handles changing video dimensions and explicit reset', () => {
  const tracker = createCentroidTracker({ maxCentroidDistance: 60, maxMissedFrames: 2 });

  // 640x360: box at [160, 90, 80, 60] -> centroid (200, 120)
  tracker.update([makeDetection('car', [160, 90, 80, 60])], {
    timestamp: 1000,
    frameWidth: 640,
    frameHeight: 360,
  });

  // Resolution doubles to 1280x720: same object now at [320, 180, 160, 120] -> centroid (400, 240)
  // Without rescaling, distance would be ~223px (> 60px) and it would fail to match.
  const scaled = tracker.update([makeDetection('car', [320, 180, 160, 120])], {
    timestamp: 1100,
    frameWidth: 1280,
    frameHeight: 720,
  });
  assert.equal(scaled.trackedDetections[0].trackId, 'track-1');

  tracker.reset();
  assert.equal(tracker.getTracks().length, 0);

  const afterReset = tracker.update([makeDetection('car', [320, 180, 160, 120])], {
    timestamp: 2000,
    frameWidth: 1280,
    frameHeight: 720,
  });
  assert.equal(afterReset.trackedDetections[0].trackId, 'track-1');
  assert.equal(afterReset.trackedDetections[0].firstSeenAt, 2000);
});
