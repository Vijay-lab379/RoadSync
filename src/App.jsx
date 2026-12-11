import { useState } from 'react';
import RoutePlanner from './components/RoutePlanner.jsx';
import TrafficV2XDetector from './components/TrafficV2XDetector.jsx';
import './App.css';

export default function App() {
  const [activeView, setActiveView] = useState('vision'); // 'vision' | 'routing'

  return (
    <div className="roadsync-app">
      <nav className="roadsync-nav" aria-label="ROADSYNC Modules">
        <div className="roadsync-nav-brand">
          <span className="roadsync-logo-tag">ROADSYNC</span>
          <span className="roadsync-nav-subtitle">
            Vision-Assisted Connected Mobility Prototype
          </span>
        </div>

        <div className="roadsync-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'vision'}
            className={`roadsync-tab ${activeView === 'vision' ? 'is-active' : ''}`}
            onClick={() => setActiveView('vision')}
          >
            Vision &amp; Zone Monitor
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'routing'}
            className={`roadsync-tab ${activeView === 'routing' ? 'is-active' : ''}`}
            onClick={() => setActiveView('routing')}
          >
            Route Planner
          </button>
        </div>
      </nav>

      {activeView === 'vision' ? <TrafficV2XDetector /> : <RoutePlanner />}
    </div>
  );
}
