export const TARGET_CLASSES = new Set(['car', 'truck', 'motorcycle', 'person']);

export const CLASS_META = {
  car: { label: 'Car', color: '#38bdf8', short: 'VEH' },
  truck: { label: 'Truck', color: '#a78bfa', short: 'TRK' },
  motorcycle: { label: 'Motorcycle', color: '#34d399', short: 'MOTO' },
  person: { label: 'Person', color: '#fbbf24', short: 'PED' },
};

export const PROXIMITY_COLORS = {
  critical: '#ff3b5c',
  caution: '#f59e0b',
  safe: null,
};

const PROXIMITY_RANK = { critical: 0, caution: 1, safe: 2 };

export function classifyProximity(areaPct, heightPct, criticalAreaPct) {
  const cautionAreaPct = Math.max(3, criticalAreaPct * 0.48);
  const criticalHeightPct = Math.min(82, Math.max(38, criticalAreaPct * 3.1));
  const cautionHeightPct = Math.min(65, Math.max(24, cautionAreaPct * 3.1));

  if (areaPct >= criticalAreaPct || heightPct >= criticalHeightPct) {
    return 'critical';
  }
  if (areaPct >= cautionAreaPct || heightPct >= cautionHeightPct) {
    return 'caution';
  }
  return 'safe';
}

export function processDetections(
  rawPredictions,
  frameWidth,
  frameHeight,
  { proximityThresholdPct, targetClassesOnly }
) {
  const frameArea = frameWidth * frameHeight;

  return rawPredictions
    .filter((pred) => !targetClassesOnly || TARGET_CLASSES.has(pred.class))
    .map((pred, idx) => {
      const [, , w, h] = pred.bbox;
      const areaPct = frameArea > 0 ? ((w * h) / frameArea) * 100 : 0;
      const heightPct = frameHeight > 0 ? (h / frameHeight) * 100 : 0;
      const proximity = classifyProximity(areaPct, heightPct, proximityThresholdPct);
      return {
        id: `${pred.class}-${idx}-${Math.round(pred.bbox[0])}`,
        class: pred.class,
        score: pred.score,
        bbox: pred.bbox,
        areaPct,
        heightPct,
        proximity,
      };
    })
    .sort((a, b) => {
      if (PROXIMITY_RANK[a.proximity] !== PROXIMITY_RANK[b.proximity]) {
        return PROXIMITY_RANK[a.proximity] - PROXIMITY_RANK[b.proximity];
      }
      return b.areaPct - a.areaPct;
    });
}

export function deriveV2XStatus(detections, sourceMode) {
  if (sourceMode === 'idle') {
    return {
      level: 'standby',
      headline: 'V2X PERCEPTION STANDBY',
      detail: 'Activate webcam or upload a traffic MP4 video to begin BSM proximity monitoring.',
      primaryThreat: null,
    };
  }

  const criticals = detections.filter((d) => d.proximity === 'critical');
  if (criticals.length > 0) {
    const top = criticals[0];
    return {
      level: 'critical',
      headline: 'V2X COLLISION-PROXIMITY WARNING',
      detail: `Forward Collision Risk: ${top.class.toUpperCase()} (${Math.round(
        top.score * 100
      )}% conf) occupies ${top.areaPct.toFixed(1)}% frame area / ${top.heightPct.toFixed(
        0
      )}% height.`,
      primaryThreat: top,
    };
  }

  const cautions = detections.filter((d) => d.proximity === 'caution');
  if (cautions.length > 0) {
    const top = cautions[0];
    return {
      level: 'caution',
      headline: 'PROXIMITY ADVISORY',
      detail: `Approaching ${top.class.toUpperCase()} at ${top.areaPct.toFixed(
        1
      )}% frame coverage. Monitoring trajectory.`,
      primaryThreat: top,
    };
  }

  return {
    level: 'clear',
    headline: 'CORRIDOR CLEAR',
    detail:
      detections.length > 0
        ? `${detections.length} tracked object${
            detections.length > 1 ? 's' : ''
          } within safe headway bounds.`
        : 'No close-range traffic hazards detected in current frame.',
    primaryThreat: null,
  };
}

export function countTargetClasses(detections) {
  const counts = { car: 0, truck: 0, motorcycle: 0, person: 0 };
  for (const d of detections) {
    if (d.class in counts) {
      counts[d.class] += 1;
    }
  }
  return counts;
}
