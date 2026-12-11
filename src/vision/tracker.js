export function computeCentroid(bbox) {
  const [x, y, w, h] = bbox;
  return {
    x: x + w / 2,
    y: y + h / 2,
  };
}

export function euclideanDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function rescaleBbox(bbox, scaleX, scaleY) {
  return [
    bbox[0] * scaleX,
    bbox[1] * scaleY,
    bbox[2] * scaleX,
    bbox[3] * scaleY,
  ];
}

export function createCentroidTracker(options = {}) {
  const maxCentroidDistance = options.maxCentroidDistance ?? 90;
  const maxMissedFrames = options.maxMissedFrames ?? 5;
  const matchSameClass = options.matchSameClass ?? true;

  let nextTrackNumber = 1;
  const tracks = new Map();
  let lastFrameWidth = 0;
  let lastFrameHeight = 0;

  function reset() {
    tracks.clear();
    nextTrackNumber = 1;
    lastFrameWidth = 0;
    lastFrameHeight = 0;
  }

  function rescaleTracksIfDimensionsChanged(frameWidth, frameHeight) {
    if (
      frameWidth > 0 &&
      frameHeight > 0 &&
      lastFrameWidth > 0 &&
      lastFrameHeight > 0 &&
      (frameWidth !== lastFrameWidth || frameHeight !== lastFrameHeight)
    ) {
      const scaleX = frameWidth / lastFrameWidth;
      const scaleY = frameHeight / lastFrameHeight;
      for (const track of tracks.values()) {
        track.bbox = rescaleBbox(track.bbox, scaleX, scaleY);
        track.centroid = computeCentroid(track.bbox);
      }
    }

    if (frameWidth > 0 && frameHeight > 0) {
      lastFrameWidth = frameWidth;
      lastFrameHeight = frameHeight;
    }
  }

  function update(detections, context = {}) {
    const timestamp = context.timestamp ?? Date.now();
    const frameWidth = context.frameWidth ?? 0;
    const frameHeight = context.frameHeight ?? 0;

    rescaleTracksIfDimensionsChanged(frameWidth, frameHeight);

    const detectionCentroids = detections.map((det) => computeCentroid(det.bbox));
    const existingTracks = Array.from(tracks.values());

    // Build all valid (track, detection) distance pairs
    const candidates = [];
    for (let tIdx = 0; tIdx < existingTracks.length; tIdx += 1) {
      const track = existingTracks[tIdx];
      for (let dIdx = 0; dIdx < detections.length; dIdx += 1) {
        const det = detections[dIdx];
        if (matchSameClass && track.class !== det.class) {
          continue;
        }
        const dist = euclideanDistance(track.centroid, detectionCentroids[dIdx]);
        if (dist <= maxCentroidDistance) {
          candidates.push({ tIdx, dIdx, dist });
        }
      }
    }

    // Greedy 1-to-1 matching by shortest centroid distance
    candidates.sort((a, b) => a.dist - b.dist);

    const matchedTrackIndices = new Set();
    const matchedDetectionIndices = new Set();
    const trackForDetection = new Array(detections.length).fill(null);

    for (const pair of candidates) {
      if (
        matchedTrackIndices.has(pair.tIdx) ||
        matchedDetectionIndices.has(pair.dIdx)
      ) {
        continue;
      }

      const track = existingTracks[pair.tIdx];
      const det = detections[pair.dIdx];
      const centroid = detectionCentroids[pair.dIdx];

      matchedTrackIndices.add(pair.tIdx);
      matchedDetectionIndices.add(pair.dIdx);

      track.bbox = det.bbox;
      track.centroid = centroid;
      track.score = det.score;
      track.areaPct = det.areaPct;
      track.heightPct = det.heightPct;
      track.proximity = det.proximity;
      track.lastSeenAt = timestamp;
      track.missedFrames = 0;
      track.seenCount += 1;

      trackForDetection[pair.dIdx] = track;
    }

    // Increment missedFrames on unmatched tracks and expire stale ones
    const expiredTrackIds = [];
    for (let tIdx = 0; tIdx < existingTracks.length; tIdx += 1) {
      if (matchedTrackIndices.has(tIdx)) continue;
      const track = existingTracks[tIdx];
      track.missedFrames += 1;
      if (track.missedFrames > maxMissedFrames) {
        tracks.delete(track.trackId);
        expiredTrackIds.push(track.trackId);
      }
    }

    // Create new tracks for unmatched detections
    for (let dIdx = 0; dIdx < detections.length; dIdx += 1) {
      if (matchedDetectionIndices.has(dIdx)) continue;
      const det = detections[dIdx];
      const centroid = detectionCentroids[dIdx];
      const trackId = `track-${nextTrackNumber}`;
      nextTrackNumber += 1;

      const newTrack = {
        trackId,
        class: det.class,
        bbox: det.bbox,
        centroid,
        score: det.score,
        areaPct: det.areaPct,
        heightPct: det.heightPct,
        proximity: det.proximity,
        firstSeenAt: timestamp,
        lastSeenAt: timestamp,
        missedFrames: 0,
        seenCount: 1,
      };

      tracks.set(trackId, newTrack);
      trackForDetection[dIdx] = newTrack;
    }

    const trackedDetections = detections.map((det, idx) => {
      const track = trackForDetection[idx];
      return {
        ...det,
        trackId: track.trackId,
        centroid: track.centroid,
        firstSeenAt: track.firstSeenAt,
        lastSeenAt: track.lastSeenAt,
        trackAgeMs: Math.max(0, track.lastSeenAt - track.firstSeenAt),
      };
    });

    return {
      trackedDetections,
      tracks: Array.from(tracks.values()).map((t) => ({ ...t })),
      expiredTrackIds,
    };
  }

  return {
    update,
    reset,
    getTracks: () => Array.from(tracks.values()).map((t) => ({ ...t })),
  };
}
