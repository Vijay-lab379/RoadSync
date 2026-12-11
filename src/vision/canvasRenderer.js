import { CLASS_META, PROXIMITY_COLORS } from './proximity.js';
import {
  DEFAULT_MONITORING_ZONE,
  ZONE_STATES,
  resolveZoneRect,
} from './zoneMonitor.js';

const ZONE_OVERLAY_STYLES = {
  [ZONE_STATES.NORMAL]: {
    stroke: 'rgba(56, 189, 248, 0.55)',
    fill: 'rgba(56, 189, 248, 0.04)',
    labelBg: 'rgba(15, 23, 42, 0.8)',
    labelText: '#7dd3fc',
    label: 'Normal',
  },
  [ZONE_STATES.OBSERVING]: {
    stroke: 'rgba(245, 158, 11, 0.78)',
    fill: 'rgba(245, 158, 11, 0.07)',
    labelBg: 'rgba(245, 158, 11, 0.9)',
    labelText: '#060b14',
    label: 'Observing',
  },
  [ZONE_STATES.POTENTIAL_BUILDUP]: {
    stroke: 'rgba(255, 59, 92, 0.82)',
    fill: 'rgba(255, 59, 92, 0.09)',
    labelBg: 'rgba(255, 59, 92, 0.92)',
    labelText: '#ffffff',
    label: 'Potential Buildup',
  },
};

export function drawCornerBrackets(ctx, x, y, w, h, color, lineWidth) {
  const len = Math.max(10, Math.min(24, w * 0.2, h * 0.2));
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  // Top-right
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  // Bottom-right
  ctx.moveTo(x + w, y + h - len);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - len, y + h);
  // Bottom-left
  ctx.moveTo(x + len, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - len);
  ctx.stroke();
  ctx.restore();
}

function drawMonitoringZone(ctx, canvas, scale, zoneState) {
  const zoneRect =
    zoneState?.zoneRect ??
    resolveZoneRect(DEFAULT_MONITORING_ZONE, canvas.width, canvas.height);

  if (zoneRect.width <= 0 || zoneRect.height <= 0) return;

  const stateKey = zoneState?.state ?? ZONE_STATES.NORMAL;
  const style = ZONE_OVERLAY_STYLES[stateKey] || ZONE_OVERLAY_STYLES[ZONE_STATES.NORMAL];

  ctx.save();
  ctx.fillStyle = style.fill;
  ctx.fillRect(zoneRect.x, zoneRect.y, zoneRect.width, zoneRect.height);

  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = 2 * scale;
  ctx.setLineDash([8 * scale, 6 * scale]);
  ctx.strokeRect(zoneRect.x, zoneRect.y, zoneRect.width, zoneRect.height);
  ctx.setLineDash([]);

  const zoneFontSize = Math.round(11 * scale);
  ctx.font = `700 ${zoneFontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.textBaseline = 'middle';
  const zoneLabel = `MONITORED ZONE · ${style.label.toUpperCase()}`;
  const padX = 7 * scale;
  const pillH = 20 * scale;
  const textW = ctx.measureText(zoneLabel).width;
  const pillW = textW + padX * 2;
  const pillX = zoneRect.x + 6 * scale;
  const pillY = zoneRect.y + 6 * scale;

  ctx.fillStyle = style.labelBg;
  ctx.fillRect(pillX, pillY, pillW, pillH);
  ctx.fillStyle = style.labelText;
  ctx.fillText(zoneLabel, pillX + padX, pillY + pillH / 2);
  ctx.restore();
}

export function drawDetectionsOnCanvas(canvas, video, detections, zoneState = null) {
  if (!canvas || !video || video.videoWidth === 0 || video.videoHeight === 0) {
    return;
  }

  if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const scale = Math.max(1, canvas.width / 960);

  // Render normalized monitoring zone overlay behind bounding boxes
  drawMonitoringZone(ctx, canvas, scale, zoneState);

  const fontSize = Math.round(13 * scale);
  ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.textBaseline = 'middle';

  let hasCritical = false;

  for (const item of detections) {
    const [rawX, rawY, rawW, rawH] = item.bbox;
    const x = Math.max(0, rawX);
    const y = Math.max(0, rawY);
    const w = Math.min(canvas.width - x, rawW);
    const h = Math.min(canvas.height - y, rawH);

    const baseColor = CLASS_META[item.class]?.color || '#94a3b8';
    const strokeColor = PROXIMITY_COLORS[item.proximity] || baseColor;
    const isCritical = item.proximity === 'critical';
    const isCaution = item.proximity === 'caution';
    if (isCritical) hasCritical = true;

    // Subtle fill highlight for close threats
    if (isCritical) {
      ctx.fillStyle = 'rgba(255, 59, 92, 0.16)';
      ctx.fillRect(x, y, w, h);
    } else if (isCaution) {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
      ctx.fillRect(x, y, w, h);
    }

    // Main bounding box
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = (isCritical ? 3.5 : isCaution ? 2.5 : 2) * scale;
    ctx.strokeRect(x, y, w, h);

    // Tactical corner brackets
    drawCornerBrackets(
      ctx,
      x,
      y,
      w,
      h,
      strokeColor,
      (isCritical ? 5 : 3.5) * scale
    );

    // Label pill with trackId, class, confidence, and area
    const confPct = Math.round(item.score * 100);
    const areaText = `${item.areaPct.toFixed(1)}%`;
    const prefix = isCritical ? 'ALERT · ' : '';
    const trackPrefix = item.trackId ? `${item.trackId} · ` : '';
    const labelText = `${prefix}${trackPrefix}${item.class.toUpperCase()} ${confPct}% · ${areaText}`;

    const padX = 8 * scale;
    const pillHeight = 24 * scale;
    const textWidth = ctx.measureText(labelText).width;
    const pillWidth = textWidth + padX * 2;
    const pillX = Math.min(x, Math.max(0, canvas.width - pillWidth));
    const pillY = y >= pillHeight + 4 ? y - pillHeight - 4 : y + 4;

    ctx.fillStyle = strokeColor;
    ctx.fillRect(pillX, pillY, pillWidth, pillHeight);

    ctx.fillStyle = isCritical ? '#ffffff' : '#060b14';
    ctx.fillText(labelText, pillX + padX, pillY + pillHeight / 2);
  }

  // On-canvas HUD warning banner when any object is critically close
  if (hasCritical) {
    const borderW = 6 * scale;
    ctx.strokeStyle = 'rgba(255, 59, 92, 0.85)';
    ctx.lineWidth = borderW;
    ctx.strokeRect(
      borderW / 2,
      borderW / 2,
      canvas.width - borderW,
      canvas.height - borderW
    );

    const alertMsg = 'V2X PROXIMITY ALERT — OBJECT CLOSE TO CAMERA';
    const bannerFontSize = Math.round(14 * scale);
    ctx.font = `800 ${bannerFontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    const msgW = ctx.measureText(alertMsg).width + 28 * scale;
    const msgH = 30 * scale;
    const msgX = Math.max(8, (canvas.width - msgW) / 2);
    const msgY = 12 * scale;

    ctx.fillStyle = 'rgba(255, 59, 92, 0.92)';
    ctx.fillRect(msgX, msgY, msgW, msgH);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(alertMsg, canvas.width / 2, msgY + msgH / 2);
    ctx.textAlign = 'left';
  }
}
