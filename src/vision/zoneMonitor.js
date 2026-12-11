export const ZONE_STATES = {
  NORMAL: 'NORMAL',
  OBSERVING: 'OBSERVING',
  POTENTIAL_BUILDUP: 'POTENTIAL_BUILDUP',
};

export const DEFAULT_MONITORING_ZONE = {
  x: 0.2,
  y: 0.45,
  width: 0.6,
  height: 0.5,
};

export function resolveZoneRect(zone, frameWidth, frameHeight) {
  if (frameWidth <= 0 || frameHeight <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  return {
    x: zone.x * frameWidth,
    y: zone.y * frameHeight,
    width: zone.width * frameWidth,
    height: zone.height * frameHeight,
  };
}

export function doesBboxOverlapZone(bbox, zoneRect, minOverlapRatio = 0) {
  const [bx, by, bw, bh] = bbox;
  if (bw <= 0 || bh <= 0 || zoneRect.width <= 0 || zoneRect.height <= 0) {
    return false;
  }

  const interLeft = Math.max(bx, zoneRect.x);
  const interTop = Math.max(by, zoneRect.y);
  const interRight = Math.min(bx + bw, zoneRect.x + zoneRect.width);
  const interBottom = Math.min(by + bh, zoneRect.y + zoneRect.height);

  const interWidth = interRight - interLeft;
  const interHeight = interBottom - interTop;

  if (interWidth <= 0 || interHeight <= 0) {
    return false;
  }

  if (minOverlapRatio <= 0) {
    return true;
  }

  const bboxArea = bw * bh;
  const interArea = interWidth * interHeight;
  return interArea / bboxArea >= minOverlapRatio;
}

export function classifyZoneState(
  occupants,
  {
    observingMs = 2000,
    buildupMs = 5000,
    buildupMinObjects = 2,
  } = {}
) {
  if (occupants.length === 0) {
    return ZONE_STATES.NORMAL;
  }

  let maxDwellMs = 0;
  for (const occupant of occupants) {
    if (occupant.dwellMs > maxDwellMs) {
      maxDwellMs = occupant.dwellMs;
    }
  }

  if (
    maxDwellMs >= buildupMs ||
    (occupants.length >= buildupMinObjects && maxDwellMs >= observingMs)
  ) {
    return ZONE_STATES.POTENTIAL_BUILDUP;
  }

  if (maxDwellMs >= observingMs) {
    return ZONE_STATES.OBSERVING;
  }

  return ZONE_STATES.NORMAL;
}

export function createZoneMonitor(options = {}) {
  let zone = { ...(options.zone ?? DEFAULT_MONITORING_ZONE) };
  const minOverlapRatio = options.minOverlapRatio ?? 0;
  const observingMs = options.observingMs ?? 2000;
  const buildupMs = options.buildupMs ?? 5000;
  const buildupMinObjects = options.buildupMinObjects ?? 2;

  const zoneEntries = new Map();

  function reset() {
    zoneEntries.clear();
  }
 
  function setZone(newZone) {
    zone = { ...newZone };
    reset();
  }

  function update(tracks, context = {}) {
    const timestamp = context.timestamp ?? Date.now();
    const frameWidth = context.frameWidth ?? 0;
    const frameHeight = context.frameHeight ?? 0;

    const zoneRect = resolveZoneRect(zone, frameWidth, frameHeight);
    const activeTrackIds = new Set();

    for (const track of tracks) {
      activeTrackIds.add(track.trackId);

      // Keep existing zone entry if track is temporarily missed by detector
      if (track.missedFrames > 0) {
        continue;
      }

      const overlaps = doesBboxOverlapZone(track.bbox, zoneRect, minOverlapRatio);
      const existing = zoneEntries.get(track.trackId);

      if (overlaps) {
        if (!existing) {
          zoneEntries.set(track.trackId, {
            trackId: track.trackId,
            class: track.class,
            bbox: track.bbox,
            enteredAt: timestamp,
            lastSeenInZoneAt: timestamp,
          });
        } else {
          existing.class = track.class;
          existing.bbox = track.bbox;
          existing.lastSeenInZoneAt = timestamp;
        }
      } else if (existing) {
        zoneEntries.delete(track.trackId);
      }
    }

    // Remove entries for tracks that have expired or been cleared
    for (const trackId of zoneEntries.keys()) {
      if (!activeTrackIds.has(trackId)) {
        zoneEntries.delete(trackId);
      }
    }

    const occupants = Array.from(zoneEntries.values()).map((entry) => ({
      ...entry,
      dwellMs: Math.max(0, entry.lastSeenInZoneAt - entry.enteredAt),
    }));

    const maxDwellMs = occupants.reduce(
      (max, item) => (item.dwellMs > max ? item.dwellMs : max),
      0
    );

    const state = classifyZoneState(occupants, {
      observingMs,
      buildupMs,
      buildupMinObjects,
    });

    return {
      state,
      zoneRect,
      occupants,
      occupantCount: occupants.length,
      maxDwellMs,
    };
  }

  return {
    update,
    reset,
    setZone,
    getZone: () => ({ ...zone }),
  };
}
