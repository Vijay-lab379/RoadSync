import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-webgl';
import '@tensorflow/tfjs-backend-cpu';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import {
  CLASS_META,
  PROXIMITY_COLORS,
  ZONE_STATES,
  countTargetClasses,
  createCentroidTracker,
  createZoneMonitor,
  deriveV2XStatus,
  drawDetectionsOnCanvas,
  processDetections,
} from '../vision';
import './TrafficV2XDetector.css';

const ZONE_STATE_LABELS = {
  [ZONE_STATES.NORMAL]: 'Normal',
  [ZONE_STATES.OBSERVING]: 'Observing',
  [ZONE_STATES.POTENTIAL_BUILDUP]: 'Potential Buildup',
};

const ZONE_STATE_DESCRIPTIONS = {
  [ZONE_STATES.NORMAL]: 'Monitored zone clear or brief pass-throughs only.',
  [ZONE_STATES.OBSERVING]: 'Tracked object(s) remaining in monitored zone.',
  [ZONE_STATES.POTENTIAL_BUILDUP]:
    'Extended object presence detected in monitored zone.',
};

const EMPTY_ZONE_STATUS = {
  state: ZONE_STATES.NORMAL,
  occupants: [],
  occupantCount: 0,
  maxDwellMs: 0,
};

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export default function TrafficV2XDetector() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const modelRef = useRef(null);
  const streamRef = useRef(null);
  const objectUrlRef = useRef(null);
  const rafIdRef = useRef(null);
  const isDetectingRef = useRef(false);
  const isSwitchingBackendRef = useRef(false);
  const lastFpsSampleRef = useRef({ time: 0, frames: 0, fps: 0 });
  const trackerRef = useRef(null);
  const zoneMonitorRef = useRef(null);
  const sourceModeRef = useRef('idle');
  const lastVideoTimeMsRef = useRef(-1);

  const [modelStatus, setModelStatus] = useState('loading'); // 'loading' | 'ready' | 'error'
  const [modelError, setModelError] = useState('');
  const [activeBackend, setActiveBackend] = useState('webgl');
  const [sourceMode, setSourceMode] = useState('idle'); // 'idle' | 'webcam' | 'video'
  const [sourceError, setSourceError] = useState('');
  const [videoFileName, setVideoFileName] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [videoResolution, setVideoResolution] = useState({ width: 0, height: 0 });

  const [minConfidence, setMinConfidence] = useState(0.5);
  const [proximityThresholdPct, setProximityThresholdPct] = useState(15);
  const [targetClassesOnly, setTargetClassesOnly] = useState(true);

  const [detections, setDetections] = useState([]);
  const [zoneStatus, setZoneStatus] = useState(EMPTY_ZONE_STATUS);
  const [telemetry, setTelemetry] = useState({ inferenceMs: 0, fps: 0 });
  const [monitoringZone, setMonitoringZone] = useState({
    x: 0.2,
    y: 0.45,
    width: 0.6,
    height: 0.5,
  });

  const zoneInteractionRef = useRef(null);
  const monitoringZoneRef = useRef(monitoringZone );
  const settingsRef = useRef({
    minConfidence,
    proximityThresholdPct,
    targetClassesOnly,
  });

  useEffect(() => {
    sourceModeRef.current = sourceMode;
  }, [sourceMode]);
git
  useEffect(() => {
    settingsRef.current = {
      minConfidence,
      proximityThresholdPct,
      targetClassesOnly,
    };
  }, [minConfidence, proximityThresholdPct, targetClassesOnly]);

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  const stopAllMedia = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }

    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
    }

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    clearCanvas();
    trackerRef.current?.reset();
    zoneMonitorRef.current?.reset();
    lastVideoTimeMsRef.current = -1;
    setDetections([]);
    setZoneStatus(EMPTY_ZONE_STATUS);
    setTelemetry({ inferenceMs: 0, fps: 0 });
    setCurrentTime(0);
    setDuration(0);
    setVideoResolution({ width: 0, height: 0 });
    setIsPlaying(false);
  }, [clearCanvas]);

  const loadModel = useCallback(async () => {
    setModelStatus('loading');
    setModelError('');
    try {
      try {
        await tf.setBackend('webgl');
      } catch {
        await tf.setBackend('cpu');
      }
      await tf.ready();
      setActiveBackend(tf.getBackend() || 'cpu');

      if (modelRef.current) {
        modelRef.current.dispose();
        modelRef.current = null;
      }

      const loadedModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
      modelRef.current = loadedModel;
      setModelStatus('ready');
    } catch (err) {
      setModelStatus('error');
      setModelError(
        err instanceof Error
          ? err.message
          : 'Failed to load COCO-SSD model. Check network access and WebGL/CPU support.'
      );
    }
  }, []);

  // Initialize TFJS backend and load COCO-SSD on mount
  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        try {
          await tf.setBackend('webgl');
        } catch {
          await tf.setBackend('cpu');
        }
        await tf.ready();
        if (cancelled) return;
        setActiveBackend(tf.getBackend() || 'cpu');

        const loadedModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
        if (cancelled) {
          loadedModel.dispose();
          return;
        }
        modelRef.current = loadedModel;
        setModelStatus('ready');
      } catch (err) {
        if (cancelled) return;
        setModelStatus('error');
        setModelError(
          err instanceof Error
            ? err.message
            : 'Failed to initialize TensorFlow.js COCO-SSD model.'
        );
      }
    }

    init();

    return () => {
      cancelled = true;
      stopAllMedia();
      if (modelRef.current) {
        modelRef.current.dispose();
        modelRef.current = null;
      }
    };
  }, [stopAllMedia]);

  const detectCurrentFrame = useCallback(async () => {
    const model = modelRef.current;
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (
      !model ||
      !video ||
      !canvas ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0 ||
      isDetectingRef.current ||
      isSwitchingBackendRef.current
    ) {
      return;
    }

    isDetectingRef.current = true;
    const {
      minConfidence: confThreshold,
      proximityThresholdPct: proxThreshold,
      targetClassesOnly: filterTargets,
    } = settingsRef.current;

    try {
      const start = performance.now();
      const rawPredictions = await model.detect(video, 20, confThreshold);
      const elapsedMs = performance.now() - start;

      const processed = processDetections(
        rawPredictions,
        video.videoWidth,
        video.videoHeight,
        {
          proximityThresholdPct: proxThreshold,
          targetClassesOnly: filterTargets,
        }
      );

      const now = performance.now();
      let detectionTimestamp = now;
      if (sourceModeRef.current === 'video') {
        const mediaTs = Math.round(video.currentTime * 1000);
        if (
          lastVideoTimeMsRef.current >= 0 &&
          mediaTs < lastVideoTimeMsRef.current
        ) {
          trackerRef.current?.reset();
          zoneMonitorRef.current?.reset();
        }
        lastVideoTimeMsRef.current = mediaTs;
        detectionTimestamp = mediaTs;
      }

      if (!trackerRef.current) {
        trackerRef.current = createCentroidTracker();
      }
      if (!zoneMonitorRef.current) {
        zoneMonitorRef.current = createZoneMonitor();
      }

      const { trackedDetections, tracks } = trackerRef.current.update(
        processed,
        {
          timestamp: detectionTimestamp,
          frameWidth: video.videoWidth,
          frameHeight: video.videoHeight,
        }
      );

      const zoneResult = zoneMonitorRef.current.update(tracks, {
        timestamp: detectionTimestamp,
        frameWidth: video.videoWidth,
        frameHeight: video.videoHeight,
      });

      drawDetectionsOnCanvas(canvas, video, trackedDetections, zoneResult);
      setDetections(trackedDetections);
      setZoneStatus({
        state: zoneResult.state,
        occupants: zoneResult.occupants,
        occupantCount: zoneResult.occupantCount,
        maxDwellMs: zoneResult.maxDwellMs,
      });

      const tracker = lastFpsSampleRef.current;
      if (tracker.time === 0) {
        tracker.time = now;
      }
      tracker.frames += 1;
      const delta = now - tracker.time;
      if (delta >= 500) {
        tracker.fps = Math.round((tracker.frames * 1000) / delta);
        tracker.frames = 0;
        tracker.time = now;
      }

      setTelemetry({
        inferenceMs: Math.round(elapsedMs),
        fps: tracker.fps,
      });
    } catch {
      // Ignore transient frame errors during source switch or resize
    } finally {
      isDetectingRef.current = false;
    }
  }, []);

  // Animation-frame detection loop while media is active and playing
  useEffect(() => {
    if (modelStatus !== 'ready' || sourceMode === 'idle' || !isPlaying) {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      return;
    }

    let active = true;
    lastFpsSampleRef.current = { time: performance.now(), frames: 0, fps: 0 };

    const loop = async () => {
      if (!active) return;
      const video = videoRef.current;
      if (video && !video.paused && !video.ended) {
        await detectCurrentFrame();
      }
      if (active) {
        rafIdRef.current = requestAnimationFrame(loop);
      }
    };

    rafIdRef.current = requestAnimationFrame(loop);

    return () => {
      active = false;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [modelStatus, sourceMode, isPlaying, detectCurrentFrame]);

  // Re-evaluate frame immediately when sliders change while video is paused
  useEffect(() => {
    if (modelStatus === 'ready' && sourceMode === 'video' && !isPlaying) {
      detectCurrentFrame();
    }
  }, [
    minConfidence,
    proximityThresholdPct,
    targetClassesOnly,
    modelStatus,
    sourceMode,
    isPlaying,
    detectCurrentFrame,
  ]);

  const handleBackendSwitch = async (nextBackend) => {
    if (nextBackend === activeBackend || isSwitchingBackendRef.current) return;
    isSwitchingBackendRef.current = true;
    try {
      while (isDetectingRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await tf.setBackend(nextBackend);
      await tf.ready();
      setActiveBackend(tf.getBackend() || nextBackend);
    } catch (err) {
      setSourceError(
        err instanceof Error
          ? `Could not switch to ${nextBackend}: ${err.message}`
          : `Could not switch to ${nextBackend} backend.`
      );
    } finally {
      isSwitchingBackendRef.current = false;
    }
  };

  const handleToggleWebcam = async () => {
    setSourceError('');

    if (sourceMode === 'webcam') {
      stopAllMedia();
      setSourceMode('idle');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setSourceError('Webcam access is unavailable in this browser or context.');
      return;
    }

    stopAllMedia();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });

      const video = videoRef.current;
      if (!video) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      streamRef.current = stream;
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();

      setVideoFileName('');
      setSourceMode('webcam');
      setIsPlaying(true);
    } catch (err) {
      stopAllMedia();
      setSourceMode('idle');
      setSourceError(
        err instanceof Error
          ? `Webcam error: ${err.message}`
          : 'Unable to access laptop webcam.'
      );
    }
  };

  const loadVideoFile = useCallback(
    async (file) => {
      if (!file) return;
      const isVideoFile =
        file.type.startsWith('video/') ||
        /\.(mp4|webm|mov|m4v|ogg)$/i.test(file.name);

      if (!isVideoFile) {
        setSourceError('Please select a valid MP4 or video file.');
        return;
      }

      setSourceError('');
      stopAllMedia();

      const video = videoRef.current;
      if (!video) return;

      const url = URL.createObjectURL(file);
      objectUrlRef.current = url;
      video.src = url;
      video.loop = isLooping;
      video.muted = true;
      video.playsInline = true;

      setVideoFileName(file.name);
      setSourceMode('video');

      try {
        await video.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    },
    [isLooping, stopAllMedia]
  );

  const handleFileInputChange = (event) => {
    const file = event.target.files?.[0];
    if (file) {
      loadVideoFile(file);
    }
    event.target.value = '';
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDraggingOver(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      loadVideoFile(file);
    }
  };

  const handleTogglePlayPause = async () => {
    const video = videoRef.current;
    if (!video || sourceMode !== 'video') return;
    if (video.paused || video.ended) {
      try {
        await video.play();
        setIsPlaying(true);
      } catch (err) {
        setSourceError(
          err instanceof Error ? err.message : 'Unable to resume playback.'
        );
      }
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const handleRestartVideo = async () => {
    const video = videoRef.current;
    if (!video || sourceMode !== 'video') return;
    trackerRef.current?.reset();
    zoneMonitorRef.current?.reset();
    lastVideoTimeMsRef.current = -1;
    setZoneStatus(EMPTY_ZONE_STATUS);
    video.currentTime = 0;
    setCurrentTime(0);
    try {
      await video.play();
      setIsPlaying(true);
    } catch {
      detectCurrentFrame();
    }
  };

  const handleToggleLoop = () => {
    const next = !isLooping;
    setIsLooping(next);
    if (videoRef.current) {
      videoRef.current.loop = next;
    }
  };

  const handleSeek = (event) => {
    const video = videoRef.current;
    if (!video || sourceMode !== 'video') return;
    const nextTime = Number(event.target.value);
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  // Compute simulated V2X collision-proximity state from active detections
  const v2xStatus = useMemo(
    () => deriveV2XStatus(detections, sourceMode),
    [detections, sourceMode]
  );

  const classCounts = useMemo(
    () => countTargetClasses(detections),
    [detections]
  );

  const zoneOccupantByTrackId = useMemo(() => {
    const map = new Map();
    for (const occupant of zoneStatus.occupants) {
      map.set(occupant.trackId, occupant);
    }
    return map;
  }, [zoneStatus.occupants]);

  function handleZonePointerDown(e) {
    e.preventDefault();

    const frame = e.currentTarget.parentElement;
    const rect = frame.getBoundingClientRect();

    zoneInteractionRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      frameWidth: rect.width,
      frameHeight: rect.height,
      initialZone: { ...monitoringZoneRef.current },
      resize: e.target.dataset.resize || null,
    };

    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleZonePointerMove(e) {
    const interaction = zoneInteractionRef.current;
    if (!interaction) return;

    const {
      startX,
      startY,
      frameWidth,
      frameHeight,
      initialZone,
      resize,
    } = interaction;

    const dx = (e.clientX - startX) / frameWidth;
    const dy = (e.clientY - startY) / frameHeight;

    const minSize = 0.08;
    let next = { ...initialZone };

    if (!resize) {
      // Move the entire zone
      next.x = Math.max(0, Math.min(1 - next.width, initialZone.x + dx));
      next.y = Math.max(0, Math.min(1 - next.height, initialZone.y + dy));
    } else {
      // Resize from the selected corner
      if (resize.includes('e')) {
        next.width = Math.max(minSize, Math.min(1 - initialZone.x, initialZone.width + dx));
      }

      if (resize.includes('s')) {
        next.height = Math.max(minSize, Math.min(1 - initialZone.y, initialZone.height + dy));
      }

      if (resize.includes('w')) {
        const right = initialZone.x + initialZone.width;
        next.x = Math.max(0, Math.min(right - minSize, initialZone.x + dx));
        next.width = right - next.x;
      }

      if (resize.includes('n')) {
        const bottom = initialZone.y + initialZone.height;
        next.y = Math.max(0, Math.min(bottom - minSize, initialZone.y + dy));
        next.height = bottom - next.y;
      }
    }

    monitoringZoneRef.current = next;
    setMonitoringZone(next);
  }

  function handleZonePointerUp(e) {
    if (!zoneInteractionRef.current) return;

    zoneInteractionRef.current = null;

    // Update the actual monitoring algorithm
    zoneMonitorRef.current?.setZone(monitoringZoneRef.current);

    setZoneStatus(EMPTY_ZONE_STATUS);
  }

  return (
    <div className="v2x-shell">
      <header className="v2x-header">
        <div className="v2x-brand">
          <div className="v2x-badge-dot" data-ready={modelStatus === 'ready'} />
          <div>
            <h1>SynLink Edge · V2X Traffic Vision</h1>
            <p className="v2x-subtitle">
              Real-time COCO-SSD object detection &amp; simulated V2X collision-proximity HUD
            </p>
          </div>
        </div>

        <div className="v2x-header-actions">
          <div className="v2x-model-pill" data-status={modelStatus}>
            {modelStatus === 'loading' && 'Loading COCO-SSD model...'}
            {modelStatus === 'ready' && `Model Ready · ${activeBackend.toUpperCase()}`}
            {modelStatus === 'error' && 'Model Load Failed'}
          </div>

          {modelStatus === 'error' && (
            <button type="button" className="btn btn-secondary" onClick={loadModel}>
              Retry Model
            </button>
          )}

          <button
            type="button"
            className={`btn ${sourceMode === 'webcam' ? 'btn-danger' : 'btn-primary'}`}
            onClick={handleToggleWebcam}
            disabled={modelStatus !== 'ready'}
          >
            {sourceMode === 'webcam' ? 'Stop Webcam' : 'Toggle Webcam'}
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fileInputRef.current?.click()}
            disabled={modelStatus !== 'ready'}
          >
            Upload Traffic MP4
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/*"
            className="sr-only"
            onChange={handleFileInputChange}
          />
        </div>
      </header>

      {(modelError || sourceError) && (
        <div className="v2x-error-banner" role="alert">
          <span>{modelError || sourceError}</span>
          {sourceError && (
            <button
              type="button"
              className="btn-link"
              onClick={() => setSourceError('')}
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      <main className="v2x-workspace">
        <section className="v2x-stage-column">
          <div
            className={`v2x-viewport ${isDraggingOver ? 'is-dragging' : ''} ${v2xStatus.level === 'critical' ? 'is-critical' : ''
              }`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingOver(true);
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={handleDrop}
          >
            <div
              className={`v2x-media-frame ${sourceMode === 'idle' ? 'is-hidden' : ''}`}
              style={
                videoResolution.width > 0 && videoResolution.height > 0
                  ? {
                    aspectRatio: `${videoResolution.width} / ${videoResolution.height}`,
                  }
                  : undefined
              }
            >
              <video
                ref={videoRef}
                className="v2x-video"
                muted
                playsInline
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setDuration(Number.isFinite(v.duration) ? v.duration : 0);
                  setVideoResolution({ width: v.videoWidth, height: v.videoHeight });
                }}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onSeeked={() => {
                  trackerRef.current?.reset();
                  zoneMonitorRef.current?.reset();
                  lastVideoTimeMsRef.current = -1;
                  setZoneStatus(EMPTY_ZONE_STATUS);
                  detectCurrentFrame();
                }}
              />

              <canvas ref={canvasRef} className="v2x-canvas" />
              <div
                className="monitoring-zone-editor"
                style={{
                  left: `${monitoringZone.x * 100}%`,
                  top: `${monitoringZone.y * 100}%`,
                  width: `${monitoringZone.width * 100}%`,
                  height: `${monitoringZone.height * 100}%`,
                }}
                onPointerDown={handleZonePointerDown}
                onPointerMove={handleZonePointerMove}
                onPointerUp={handleZonePointerUp}
                onPointerCancel={handleZonePointerUp}
              >
                <span className="zone-handle nw" data-resize="nw" />
                <span className="zone-handle ne" data-resize="ne" />
                <span className="zone-handle sw" data-resize="sw" />
                <span className="zone-handle se" data-resize="se" />
              </div>
            </div>

            {sourceMode === 'idle' && (
              <div className="v2x-empty-state">
                <div className="v2x-reticle" aria-hidden="true">
                  <span>V2X SENSOR IDLE</span>
                </div>
                <h2>Select a Live Feed or Traffic Video</h2>
                <p>
                  Toggle your laptop webcam or upload/drop a sample traffic <code>.mp4</code>{' '}
                  to run frame-by-frame detection for cars, trucks, motorcycles, and pedestrians.
                </p>
                <div className="v2x-empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleToggleWebcam}
                    disabled={modelStatus !== 'ready'}
                  >
                    Start Laptop Webcam
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={modelStatus !== 'ready'}
                  >
                    Upload &amp; Play MP4
                  </button>
                </div>
              </div>
            )}

            {sourceMode !== 'idle' && (
              <div className="v2x-hud-chip-row">
                <span className="hud-chip">
                  {sourceMode === 'webcam' ? 'LIVE WEBCAM' : videoFileName || 'VIDEO CLIP'}
                </span>
                {videoResolution.width > 0 && (
                  <span className="hud-chip">
                    {videoResolution.width}×{videoResolution.height}
                  </span>
                )}
                <span className="hud-chip">{telemetry.fps} FPS</span>
                <span className="hud-chip">{telemetry.inferenceMs} ms</span>
              </div>
            )}
          </div>

          {sourceMode === 'video' && (
            <div className="v2x-player-bar">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleTogglePlayPause}
              >
                {isPlaying ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleRestartVideo}
              >
                Restart
              </button>
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.05}
                value={Math.min(currentTime, duration || 0)}
                onChange={handleSeek}
                className="v2x-scrubber"
                aria-label="Video timeline"
              />
              <span className="v2x-timecode">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
              <button
                type="button"
                className={`btn btn-sm ${isLooping ? 'btn-primary' : 'btn-secondary'}`}
                onClick={handleToggleLoop}
              >
                Loop: {isLooping ? 'On' : 'Off'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  stopAllMedia();
                  setSourceMode('idle');
                }}
              >
                Close
              </button>
            </div>
          )}

          <div className="v2x-summary-strip">
            {Object.entries(CLASS_META).map(([key, meta]) => (
              <div key={key} className="summary-pill">
                <span
                  className="summary-dot"
                  style={{ backgroundColor: meta.color }}
                />
                <span className="summary-label">{meta.label}</span>
                <span className="summary-count">{classCounts[key]}</span>
              </div>
            ))}
          </div>
        </section>

        <aside className="v2x-side-panel" aria-label="Live V2X Detection Telemetry">
          <div className={`v2x-alert-card level-${v2xStatus.level}`} role="status">
            <div className="alert-header">
              <span className="alert-tag">
                {v2xStatus.level === 'critical'
                  ? 'BSM PRIORITY 1'
                  : v2xStatus.level === 'caution'
                    ? 'BSM ADVISORY'
                    : 'V2X TELEMETRY'}
              </span>
              <span className="alert-state">{v2xStatus.level.toUpperCase()}</span>
            </div>
            <h3>{v2xStatus.headline}</h3>
            <p>{v2xStatus.detail}</p>
          </div>

          <div className="v2x-panel-section">
            <div className="section-header">
              <h4>Inference &amp; Proximity Tuning</h4>
              <div className="backend-toggle" role="group" aria-label="TFJS Backend">
                <button
                  type="button"
                  className={activeBackend === 'webgl' ? 'is-active' : ''}
                  onClick={() => handleBackendSwitch('webgl')}
                  disabled={modelStatus !== 'ready'}
                >
                  WebGL
                </button>
                <button
                  type="button"
                  className={activeBackend === 'cpu' ? 'is-active' : ''}
                  onClick={() => handleBackendSwitch('cpu')}
                  disabled={modelStatus !== 'ready'}
                >
                  CPU
                </button>
              </div>
            </div>

            <label className="control-row">
              <div className="control-label">
                <span>Min Confidence</span>
                <strong>{Math.round(minConfidence * 100)}%</strong>
              </div>
              <input
                type="range"
                min={0.25}
                max={0.9}
                step={0.05}
                value={minConfidence}
                onChange={(e) => setMinConfidence(Number(e.target.value))}
              />
            </label>

            <label className="control-row">
              <div className="control-label">
                <span>Collision Proximity Threshold (Box Area)</span>
                <strong>{proximityThresholdPct}%</strong>
              </div>
              <input
                type="range"
                min={5}
                max={40}
                step={1}
                value={proximityThresholdPct}
                onChange={(e) => setProximityThresholdPct(Number(e.target.value))}
              />
            </label>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={targetClassesOnly}
                onChange={(e) => setTargetClassesOnly(e.target.checked)}
              />
              <span>Filter to V2X classes (car, truck, motorcycle, person)</span>
            </label>
          </div>

          <div className="v2x-panel-section v2x-zone-section">
            <div className="section-header">
              <h4>Zone Monitoring</h4>
              <span className={`zone-state-pill zone-${zoneStatus.state}`}>
                {ZONE_STATE_LABELS[zoneStatus.state] || 'Normal'}
              </span>
            </div>

            <p className="zone-description">
              {sourceMode === 'idle'
                ? 'Start webcam or video to monitor the forward zone.'
                : ZONE_STATE_DESCRIPTIONS[zoneStatus.state]}
            </p>

            <div className="zone-metrics-row">
              <span>In Zone: <strong>{zoneStatus.occupantCount}</strong></span>
              <span>
                Max Est. Presence:{' '}
                <strong>{(zoneStatus.maxDwellMs / 1000).toFixed(1)}s</strong>
              </span>
            </div>

            {zoneStatus.occupants.length > 0 && (
              <ul className="zone-occupants-list">
                {zoneStatus.occupants.map((occ) => (
                  <li key={occ.trackId} className="zone-occupant-row">
                    <span className="track-id-pill">{occ.trackId}</span>
                    <span className="zone-occ-class">{occ.class}</span>
                    <span className="zone-occ-dwell">
                      {(occ.dwellMs / 1000).toFixed(1)}s est.
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="v2x-panel-section v2x-detections-section">
            <div className="section-header">
              <h4>Detected Objects</h4>
              <span className="count-badge">{detections.length}</span>
            </div>

            {detections.length === 0 ? (
              <div className="empty-detections">
                {sourceMode === 'idle'
                  ? 'Waiting for video or webcam feed...'
                  : 'No target objects detected above confidence threshold.'}
              </div>
            ) : (
              <ul className="detection-list">
                {detections.map((item) => {
                  const meta = CLASS_META[item.class] || {
                    label: item.class,
                    color: '#94a3b8',
                    short: 'OBJ',
                  };
                  const confPct = Math.round(item.score * 100);
                  const zoneOccupant = item.trackId
                    ? zoneOccupantByTrackId.get(item.trackId)
                    : null;
                  return (
                    <li
                      key={item.trackId || item.id}
                      className={`detection-item proximity-${item.proximity}`}
                    >
                      <div className="detection-top">
                        <div className="detection-class">
                          <span
                            className="class-dot"
                            style={{ backgroundColor: meta.color }}
                          />
                          {item.trackId && (
                            <span className="track-id-pill">{item.trackId}</span>
                          )}
                          <span className="class-name">{item.class}</span>
                          <span className={`prox-pill prox-${item.proximity}`}>
                            {item.proximity.toUpperCase()}
                          </span>
                        </div>
                        <span className="conf-score">{confPct}%</span>
                      </div>

                      <div className="conf-bar-track">
                        <div
                          className="conf-bar-fill"
                          style={{
                            width: `${confPct}%`,
                            backgroundColor:
                              PROXIMITY_COLORS[item.proximity] || meta.color,
                          }}
                        />
                      </div>

                      <div className="detection-meta">
                        <span>Area: {item.areaPct.toFixed(1)}%</span>
                        <span>Height: {item.heightPct.toFixed(0)}%</span>
                        <span>
                          {zoneOccupant
                            ? `Zone: ${(zoneOccupant.dwellMs / 1000).toFixed(1)}s`
                            : `Box: ${Math.round(item.bbox[2])}×${Math.round(item.bbox[3])}`}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
