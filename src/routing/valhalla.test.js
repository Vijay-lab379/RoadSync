import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VALHALLA_URL,
  buildValhallaRouteRequest,
  decodePolyline,
  fetchValhallaRoutes,
  formatDistanceKm,
  formatDurationSec,
  getValhallaBaseUrl,
  parseValhallaRouteResponse,
} from './index.js';

function encodePolyline6(coords) {
  let output = '';
  let prevLat = 0;
  let prevLng = 0;

  const encodeValue = (val) => {
    let v = val < 0 ? ~(val << 1) : val << 1;
    let chunk = '';
    while (v >= 0x20) {
      chunk += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    chunk += String.fromCharCode(v + 63);
    return chunk;
  };

  for (const [lat, lng] of coords) {
    const latInt = Math.round(lat * 1e6);
    const lngInt = Math.round(lng * 1e6);
    output += encodeValue(latInt - prevLat);
    output += encodeValue(lngInt - prevLng);
    prevLat = latInt;
    prevLng = lngInt;
  }

  return output;
}

test('decodePolyline decodes Valhalla polyline6 coordinates accurately', () => {
  const original = [
    [12.9716, 77.5946],
    [12.9752, 77.6011],
    [12.981, 77.6125],
  ];
  const encoded = encodePolyline6(original);
  const decoded = decodePolyline(encoded, 6);

  assert.equal(decoded.length, 3);
  for (let i = 0; i < original.length; i += 1) {
    assert.ok(Math.abs(decoded[i][0] - original[i][0]) < 1e-5);
    assert.ok(Math.abs(decoded[i][1] - original[i][1]) < 1e-5);
  }
});

test('buildValhallaRouteRequest validates coordinates and builds auto request with alternates', () => {
  const req = buildValhallaRouteRequest(
    { lat: 12.9716, lng: 77.5946 },
    { lat: 12.9352, lng: 77.6245 },
    { alternates: 2 }
  );

  assert.deepEqual(req, {
    locations: [
      { lat: 12.9716, lon: 77.5946 },
      { lat: 12.9352, lon: 77.6245 },
    ],
    costing: 'auto',
    alternates: 2,
    directions_options: { units: 'kilometers' },
  });

  assert.throws(() => buildValhallaRouteRequest({ lat: 95, lng: 0 }, { lat: 0, lng: 0 }));
});

test('parseValhallaRouteResponse parses primary route and available alternates', () => {
  const primaryShape = encodePolyline6([
    [12.9716, 77.5946],
    [12.96, 77.61],
  ]);
  const altShape = encodePolyline6([
    [12.9716, 77.5946],
    [12.98, 77.6],
    [12.96, 77.61],
  ]);

  const parsed = parseValhallaRouteResponse({
    trip: {
      summary: { length: 5.4, time: 720 },
      legs: [
        {
          shape: primaryShape,
          maneuvers: [{ instruction: 'Head south on MG Rd.', length: 5.4, time: 720 }],
        },
      ],
    },
    alternates: [
      {
        trip: {
          summary: { length: 6.1, time: 810 },
          legs: [{ shape: altShape, maneuvers: [] }],
        },
      },
    ],
  });

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].id, 'primary');
  assert.equal(parsed[0].isPrimary, true);
  assert.equal(parsed[0].distanceKm, 5.4);
  assert.equal(parsed[0].durationSec, 720);
  assert.equal(parsed[0].coordinates.length, 2);
  assert.equal(parsed[0].maneuvers[0].instruction, 'Head south on MG Rd.');

  assert.equal(parsed[1].id, 'alt-1');
  assert.equal(parsed[1].isPrimary, false);
  assert.equal(parsed[1].coordinates.length, 3);
});

test('parseValhallaRouteResponse handles missing alternates and throws on invalid payloads', () => {
  const shape = encodePolyline6([
    [12.9716, 77.5946],
    [12.96, 77.61],
  ]);

  const single = parseValhallaRouteResponse({
    trip: {
      summary: { length: 2.2, time: 300 },
      legs: [{ shape }],
    },
  });
  assert.equal(single.length, 1);

  assert.throws(
    () => parseValhallaRouteResponse({ error: 'No path could be found for input', error_code: 442 }),
    /No path could be found/
  );
  assert.throws(() => parseValhallaRouteResponse({ trip: { legs: [] } }), /missing route legs/);
});

test('fetchValhallaRoutes handles HTTP errors without fabricating routes', async () => {
  const mockFailFetch = async () => ({
    ok: false,
    status: 400,
    json: async () => ({ error: 'Exceeded max distance' }),
  });

  await assert.rejects(
    () =>
      fetchValhallaRoutes({
        origin: { lat: 12.97, lng: 77.59 },
        destination: { lat: 13.05, lng: 77.65 },
        endpoint: 'https://example-valhalla.test',
        fetchImpl: mockFailFetch,
      }),
    /Exceeded max distance/
  );

  assert.equal(getValhallaBaseUrl(), DEFAULT_VALHALLA_URL);
  assert.equal(getValhallaBaseUrl('https://valhalla.local/'), 'https://valhalla.local');
});

test('formatDistanceKm and formatDurationSec format values cleanly', () => {
  assert.equal(formatDistanceKm(0.45), '450 m');
  assert.equal(formatDistanceKm(12.36), '12.4 km');
  assert.equal(formatDurationSec(20), '< 1 min');
  assert.equal(formatDurationSec(840), '14 min');
  assert.equal(formatDurationSec(4320), '1 hr 12 min');
});
