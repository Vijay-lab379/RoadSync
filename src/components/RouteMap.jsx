import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const DEFAULT_CENTER = [12.9716, 77.5946];
const DEFAULT_ZOOM = 12;

function createPinIcon(label, bgColor) {
  return L.divIcon({
    className: 'roadsync-map-pin-wrapper',
    html: `<div class="roadsync-map-pin" style="background:${bgColor}">${label}</div>`,
    iconSize: [52, 26],
    iconAnchor: [26, 13],
  });
}

export default function RouteMap({
  origin,
  destination,
  routes,
  selectedRouteId,
  onMapClick,
  onSelectRoute,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markersLayerRef = useRef(null);
  const routesLayerRef = useRef(null);
  const onMapClickRef = useRef(onMapClick);
  const onSelectRouteRef = useRef(onSelectRoute);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onSelectRouteRef.current = onSelectRoute;
  }, [onSelectRoute]);

  // Initialize Leaflet map once and clean up on unmount
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return undefined;

    const map = L.map(container, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    const routesLayer = L.layerGroup().addTo(map);
    const markersLayer = L.layerGroup().addTo(map);

    map.on('click', (event) => {
      const { lat, lng } = event.latlng;
      onMapClickRef.current?.({ lat, lng });
    });

    mapRef.current = map;
    routesLayerRef.current = routesLayer;
    markersLayerRef.current = markersLayer;

    return () => {
      map.remove();
      mapRef.current = null;
      routesLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);


  // Move map to selected waypoints
useEffect(() => {
  const map = mapRef.current;
  if (!map) return;

  const points = [origin, destination]
    .filter(Boolean)
    .map((point) => [point.lat, point.lng]);

  if (points.length === 2) {
    map.fitBounds(points, {
      padding: [50, 50],
      maxZoom: 15,
    });
  } else if (points.length === 1) {
    map.setView(points[0], 15);
  }
}, [origin, destination]);

  // Render origin & destination markers
  useEffect(() => {
    const markersLayer = markersLayerRef.current;
    if (!markersLayer) return;

    markersLayer.clearLayers();

    if (origin) {
      L.marker([origin.lat, origin.lng], {
        icon: createPinIcon('ORIGIN', '#10b981'),
      })
        .bindTooltip(`Origin: ${origin.lat.toFixed(5)}, ${origin.lng.toFixed(5)}`)
        .addTo(markersLayer);
    }

    if (destination) {
      L.marker([destination.lat, destination.lng], {
        icon: createPinIcon('DEST', '#ff3b5c'),
      })
        .bindTooltip(
          `Destination: ${destination.lat.toFixed(5)}, ${destination.lng.toFixed(5)}`
        )
        .addTo(markersLayer);
    }
  }, [origin, destination]);

  // Render routes and fit map bounds to selected or available route
  useEffect(() => {
    const map = mapRef.current;
    const routesLayer = routesLayerRef.current;
    if (!map || !routesLayer) return;

    routesLayer.clearLayers();

    if (!routes || routes.length === 0) {
      return;
    }

    let selectedBounds = null;
    const allBounds = L.latLngBounds([]);

    // Draw unselected alternatives first so the selected route renders on top
    const ordered = [...routes].sort((a, b) => {
      if (a.id === selectedRouteId) return 1;
      if (b.id === selectedRouteId) return -1;
      return 0;
    });

    for (const route of ordered) {
      if (!route.coordinates || route.coordinates.length === 0) continue;
      const isSelected = route.id === selectedRouteId;

      const polyline = L.polyline(route.coordinates, {
        color: isSelected ? '#38bdf8' : '#64748b',
        weight: isSelected ? 6 : 4,
        opacity: isSelected ? 0.95 : 0.65,
        dashArray: isSelected ? undefined : '8 6',
      });

      polyline.on('click', (event) => {
        L.DomEvent.stopPropagation(event);
        onSelectRouteRef.current?.(route.id);
      });

      polyline.addTo(routesLayer);

      const polyBounds = polyline.getBounds();
      allBounds.extend(polyBounds);
      if (isSelected) {
        selectedBounds = polyBounds;
      }
    }

    const targetBounds = selectedBounds || (allBounds.isValid() ? allBounds : null);
    if (targetBounds) {
      map.fitBounds(targetBounds, { padding: [40, 40], maxZoom: 16 });
    }
  }, [routes, selectedRouteId]);

  return <div ref={containerRef} className="route-map-canvas" />;
}
