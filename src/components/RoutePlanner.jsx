import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LocationSearch from './LocationSearch.jsx';
import {
  fetchValhallaRoutes,
  formatDistanceKm,
  formatDurationSec,
  getValhallaBaseUrl,
} from '../routing';
import RouteMap from './RouteMap.jsx';
import './RoutePlanner.css';

function formatCoord(coord) {
  if (!coord) return 'Click map to select';
  return `${coord.lat.toFixed(5)}, ${coord.lng.toFixed(5)}`;
}

export default function RoutePlanner() {
  const [origin, setOrigin] = useState(null);
  const [destination, setDestination] = useState(null);
  const [selectionMode, setSelectionMode] = useState('origin'); // 'origin' | 'destination'

  const [routes, setRoutes] = useState([]);
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [routeError, setRouteError] = useState('');

  const abortControllerRef = useRef(null);

  const handleOriginSelect = (location) => {
    setOrigin(location);
    setRoutes([]);
    setSelectedRouteId(null);
    setRouteError('');
  };

  const handleDestinationSelect = (location) => {
    setDestination(location);
    setRoutes([]);
    setSelectedRouteId(null);
    setRouteError('');
  };

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleMapClick = useCallback(
    (coord) => {
      setRouteError('');
      if (selectionMode === 'origin') {
        setOrigin(coord);
        if (!destination) {
          setSelectionMode('destination');
        }
      } else {
        setDestination(coord);
      }
    },
    [selectionMode, destination]
  );

  const handleReset = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setOrigin(null);
    setDestination(null);
    setSelectionMode('origin');
    setRoutes([]);
    setSelectedRouteId(null);
    setIsLoading(false);
    setRouteError('');
  };

  const handleSwap = () => {
    if (!origin && !destination) return;
    setOrigin(destination);
    setDestination(origin);
    setRoutes([]);
    setSelectedRouteId(null);
    setRouteError('');
  };

  const handleRequestRoutes = async () => {
    if (!origin || !destination) {
      setRouteError('Select both an origin and destination on the map first.');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsLoading(true);
    setRouteError('');

    try {
      const fetched = await fetchValhallaRoutes({
        origin,
        destination,
        alternates: 2,
        signal: controller.signal,
      });

      setRoutes(fetched);
      setSelectedRouteId(fetched[0]?.id ?? null);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setRoutes([]);
      setSelectedRouteId(null);
      setRouteError(
        err instanceof Error
          ? err.message
          : 'Failed to retrieve driving routes from Valhalla.'
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsLoading(false);
      }
    }
  };

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) || null,
    [routes, selectedRouteId]
  );

  const valhallaEndpoint = useMemo(() => getValhallaBaseUrl(), []);

  return (
    <div className="route-shell">
      <div className="route-workspace">
        <section className="route-map-column">
          <div className="route-search-panel">
            <LocationSearch
              label="Origin"
              placeholder="Search starting location..."
              value={origin}
              onSelect={handleOriginSelect}
            />

            <LocationSearch
              label="Destination"
              placeholder="Search destination..."
              value={destination}
              onSelect={handleDestinationSelect}
            />
          </div>
          <div className="route-map-toolbar">
            <div className="mode-pill-group" role="group" aria-label="Map click target">
              <button
                type="button"
                className={`mode-btn ${selectionMode === 'origin' ? 'is-active origin' : ''}`}
                onClick={() => setSelectionMode('origin')}
              >
                1. Set Origin
              </button>
              <button
                type="button"
                className={`mode-btn ${selectionMode === 'destination' ? 'is-active destination' : ''
                  }`}
                onClick={() => setSelectionMode('destination')}
              >
                2. Set Destination
              </button>
            </div>

            <div className="toolbar-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleSwap}
                disabled={!origin && !destination}
              >
                Swap
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleReset}
                disabled={!origin && !destination && routes.length === 0}
              >
                Reset
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleRequestRoutes}
                disabled={!origin || !destination || isLoading}
              >
                {isLoading ? 'Requesting Valhalla...' : 'Find Driving Routes'}
              </button>
            </div>
            <section className="route-map-column"></section>
          </div>

          {routeError && (
            <div className="v2x-error-banner" role="alert">
              <span>{routeError}</span>
              <button
                type="button"
                className="btn-link"
                onClick={() => setRouteError('')}
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="route-map-frame">
            <RouteMap
              origin={origin}
              destination={destination}
              routes={routes}
              selectedRouteId={selectedRouteId}
              onMapClick={handleMapClick}
              onSelectRoute={setSelectedRouteId}
            />
          </div>
        </section>

        <aside className="route-side-panel" aria-label="Route Selection and Summary">
          <div className="v2x-panel-section">
            <div className="section-header">
              <h4>Selected Waypoints</h4>
              <span className="endpoint-badge" title={valhallaEndpoint}>
                Valhalla Auto
              </span>
            </div>

            <div className="waypoint-list">
              <div
                className={`waypoint-card ${selectionMode === 'origin' ? 'is-editing' : ''
                  }`}
                onClick={() => setSelectionMode('origin')}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setSelectionMode('origin');
                }}
              >
                <span className="waypoint-dot origin" />
                <div>
                  <span className="waypoint-title">Origin</span>
                  <span className="waypoint-coords">{formatCoord(origin)}</span>
                </div>
              </div>

              <div
                className={`waypoint-card ${selectionMode === 'destination' ? 'is-editing' : ''
                  }`}
                onClick={() => setSelectionMode('destination')}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setSelectionMode('destination');
                  }
                }}
              >
                <span className="waypoint-dot destination" />
                <div>
                  <span className="waypoint-title">Destination</span>
                  <span className="waypoint-coords">{formatCoord(destination)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="v2x-panel-section route-results-section">
            <div className="section-header">
              <h4>Route Alternatives</h4>
              <span className="count-badge">{routes.length}</span>
            </div>

            {routes.length === 0 ? (
              <div className="empty-detections">
                Click the map to place Origin and Destination markers, then click{' '}
                <strong>Find Driving Routes</strong> to query Valhalla.
              </div>
            ) : (
              <ul className="route-card-list">
                {routes.map((route) => {
                  const isSelected = route.id === selectedRouteId;
                  return (
                    <li key={route.id}>
                      <button
                        type="button"
                        className={`route-option-card ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => setSelectedRouteId(route.id)}
                      >
                        <div className="route-option-top">
                          <span className="route-option-title">{route.label}</span>
                          {isSelected && (
                            <span className="selected-pill">SELECTED</span>
                          )}
                        </div>
                        <div className="route-option-metrics">
                          <span>{formatDistanceKm(route.distanceKm)}</span>
                          <span>{formatDurationSec(route.durationSec)}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {selectedRoute && selectedRoute.maneuvers.length > 0 && (
              <div className="maneuver-box">
                <h5>Turn-by-Turn Steps ({selectedRoute.maneuvers.length})</h5>
                <ol className="maneuver-list">
                  {selectedRoute.maneuvers.map((step, idx) => (
                    <li key={`${selectedRoute.id}-m-${idx}`}>
                      <span>{step.instruction}</span>
                      <span className="maneuver-dist">
                        {formatDistanceKm(step.lengthKm)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>

          <div className="route-attribution-note">
            Map data &copy; OpenStreetMap contributors. Routing via{' '}
            <code>{valhallaEndpoint}</code> (requests sent only on button click).
          </div>
        </aside>
      </div>
    </div>
  );
}
