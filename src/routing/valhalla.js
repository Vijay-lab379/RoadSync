import { decodePolyline } from './polyline.js';

export const DEFAULT_VALHALLA_URL = 'https://valhalla1.openstreetmap.de';

export function getValhallaBaseUrl(overrideUrl) {
  if (overrideUrl && typeof overrideUrl === 'string') {
    return overrideUrl.replace(/\/+$/, '');
  }
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_VALHALLA_URL
      : undefined;
  const base = envUrl && typeof envUrl === 'string' ? envUrl : DEFAULT_VALHALLA_URL;
  return base.replace(/\/+$/, '');
}

export function isValidCoordinate(coord) {
  return (
    Boolean(coord) &&
    typeof coord.lat === 'number' &&
    typeof coord.lng === 'number' &&
    Number.isFinite(coord.lat) &&
    Number.isFinite(coord.lng) &&
    coord.lat >= -90 &&
    coord.lat <= 90 &&
    coord.lng >= -180 &&
    coord.lng <= 180
  );
}

export function buildValhallaRouteRequest(origin, destination, options = {}) {
  if (!isValidCoordinate(origin) || !isValidCoordinate(destination)) {
    throw new Error('Valid origin and destination coordinates are required.');
  }

  const alternates =
    typeof options.alternates === 'number'
      ? Math.max(0, Math.min(2, Math.floor(options.alternates)))
      : 2;

  return {
    locations: [
      { lat: origin.lat, lon: origin.lng },
      { lat: destination.lat, lon: destination.lng },
    ],
    costing: 'auto',
    alternates,
    directions_options: {
      units: 'kilometers',
    },
  };
}

function parseTripObject(trip, index) {
  if (!trip || !Array.isArray(trip.legs) || trip.legs.length === 0) {
    throw new Error('Valhalla response is missing route legs.');
  }

  const coordinates = [];
  const maneuvers = [];

  for (const leg of trip.legs) {
    if (!leg || typeof leg.shape !== 'string' || leg.shape.length === 0) {
      throw new Error('Valhalla route leg is missing encoded shape geometry.');
    }

    const legCoords = decodePolyline(leg.shape, 6);
    for (let i = 0; i < legCoords.length; i += 1) {
      // Avoid duplicating shared leg boundary coordinate
      if (i === 0 && coordinates.length > 0) {
        const prev = coordinates[coordinates.length - 1];
        if (prev[0] === legCoords[0][0] && prev[1] === legCoords[0][1]) {
          continue;
        }
      }
      coordinates.push(legCoords[i]);
    }

    if (Array.isArray(leg.maneuvers)) {
      for (const m of leg.maneuvers) {
        maneuvers.push({
          instruction: m.instruction || '',
          lengthKm: typeof m.length === 'number' ? m.length : 0,
          timeSec: typeof m.time === 'number' ? m.time : 0,
        });
      }
    }
  }

  if (coordinates.length === 0) {
    throw new Error('Decoded Valhalla route geometry is empty.');
  }

  const summary = trip.summary || {};
  const distanceKm =
    typeof summary.length === 'number' && Number.isFinite(summary.length)
      ? summary.length
      : 0;
  const durationSec =
    typeof summary.time === 'number' && Number.isFinite(summary.time)
      ? summary.time
      : 0;

  return {
    id: index === 0 ? 'primary' : `alt-${index}`,
    label: index === 0 ? 'Primary Route' : `Alternative ${index}`,
    isPrimary: index === 0,
    distanceKm,
    durationSec,
    coordinates,
    maneuvers,
  };
}

export function parseValhallaRouteResponse(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid empty response from Valhalla.');
  }

  if (data.error || data.error_code) {
    throw new Error(data.error || `Valhalla error code ${data.error_code}`);
  }

  if (!data.trip) {
    throw new Error('Valhalla response does not contain a primary trip.');
  }

  const routes = [parseTripObject(data.trip, 0)];

  if (Array.isArray(data.alternates)) {
    for (let i = 0; i < data.alternates.length; i += 1) {
      const alt = data.alternates[i];
      const altTrip = alt?.trip ?? alt;
      if (altTrip && Array.isArray(altTrip.legs) && altTrip.legs.length > 0) {
        routes.push(parseTripObject(altTrip, i + 1));
      }
    }
  }

  return routes;
}

export async function fetchValhallaRoutes({
  origin,
  destination,
  endpoint,
  alternates = 2,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }

  const baseUrl = getValhallaBaseUrl(endpoint);
  const payload = buildValhallaRouteRequest(origin, destination, { alternates });

  const response = await fetchImpl(`${baseUrl}/route`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal,
  });

  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const serverMessage =
      data?.error ||
      data?.status_message ||
      `Valhalla request failed with HTTP ${response.status}`;
    throw new Error(serverMessage);
  }

  return parseValhallaRouteResponse(data);
}

export function formatDistanceKm(distanceKm) {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return '—';
  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }
  return `${distanceKm.toFixed(1)} km`;
}

export function formatDurationSec(durationSec) {
  if (!Number.isFinite(durationSec) || durationSec < 0) return '—';
  const totalMinutes = Math.round(durationSec / 60);
  if (totalMinutes < 1) {
    return '< 1 min';
  }
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours} hr ${mins} min` : `${hours} hr`;
}
