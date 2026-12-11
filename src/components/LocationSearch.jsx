import { useEffect, useState } from 'react';
import './LocationSearch.css';

export default function LocationSearch({
  label,
  placeholder,
  value,
  onSelect,
}) {
  const [query, setQuery] = useState(value?.label || '');
  const [suggestions, setSuggestions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  // Keep the input synchronized with externally selected locations
  useEffect(() => {
    setQuery(value?.label || '');
  }, [value]);

  // Search Photon API with debounce
  useEffect(() => {
    if (query.trim().length < 3 || query === value?.label) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();

    const timer = setTimeout(async () => {
      setIsLoading(true);
      setError('');

      try {
        const params = new URLSearchParams({
          q: query,
          limit: '5',
          lang: 'en',
        });

        const response = await fetch(
          `https://photon.komoot.io/api/?${params}`,
          { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error('Location search failed.');
        }

        const data = await response.json();

        const results = data.features.map((feature) => {
          const properties = feature.properties;
          const [lng, lat] = feature.geometry.coordinates;

          const name =
            properties.name ||
            properties.street ||
            properties.city ||
            'Unknown location';

          const details = [
            properties.street && properties.name !== properties.street
              ? properties.street
              : null,
            properties.city || properties.district,
            properties.state,
            properties.country,
          ]
            .filter(Boolean)
            .filter((item, index, arr) => arr.indexOf(item) === index);

          return {
            label: [name, ...details].filter(Boolean).join(', '),
            name,
            lat,
            lng,
          };
        });

        setSuggestions(results);
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError('Unable to search locations. Try again.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, value]);

  const handleChange = (event) => {
    const text = event.target.value;
    setQuery(text);
    setSuggestions([]);
    onSelect(null);
  };

  const handleSelect = (location) => {
    setQuery(location.label);
    setSuggestions([]);
    onSelect(location);
  };

  return (
    <div className="location-search">
      <label className="location-search-label">{label}</label>

      <div className="location-search-input-wrap">
        <input
          type="text"
          value={query}
          onChange={handleChange}
          placeholder={placeholder}
          autoComplete="off"
          aria-label={label}
          aria-expanded={suggestions.length > 0}
        />

        {isLoading && (
          <span className="location-search-status">Searching...</span>
        )}

        {suggestions.length > 0 && (
          <ul className="location-suggestions">
            {suggestions.map((location, index) => (
              <li key={`${location.lat}-${location.lng}-${index}`}>
                <button
                  type="button"
                  onClick={() => handleSelect(location)}
                >
                  <span className="suggestion-name">{location.name}</span>
                  <span className="suggestion-details">
                    {location.label}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && <span className="location-search-error">{error}</span>}
    </div>
  );
}