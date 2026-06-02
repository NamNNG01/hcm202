import React, {
  useEffect,
  useMemo,
  useState,
  useRef,
  useCallback,
} from "react";
import ReactGlobe from "react-globe";
import * as THREE from "three";

import { useStateValue } from "../state";
import Fade from "./fade";

import "tippy.js/dist/tippy.css";
import "tippy.js/animations/scale.css";

// Globe radius in react-globe (from library internals) - used for marker size scaling
const GLOBE_RADIUS = 300;

// Pre-create materials to avoid recreating them repeatedly
const markerMaterials = {
  1: new THREE.MeshBasicMaterial({
    color: new THREE.Color("#FFD700"),
    side: THREE.DoubleSide,
  }), // Gold - for single events
  2: new THREE.MeshBasicMaterial({
    color: new THREE.Color("#FF4500"),
    side: THREE.DoubleSide,
  }), // Orange-red - for 2 events
  3: new THREE.MeshBasicMaterial({
    color: new THREE.Color("#DC143C"),
    side: THREE.DoubleSide,
  }), // Crimson - for 3 events
  4: new THREE.MeshBasicMaterial({
    color: new THREE.Color("#9932CC"),
    side: THREE.DoubleSide,
  }), // Dark Orchid - for 4 events
  5: new THREE.MeshBasicMaterial({
    color: new THREE.Color("#FF1493"),
    side: THREE.DoubleSide,
  }), // Deep Pink - for 5+ events
};
function shortLocation(location) {
  if (!location) return "";

  return location.split(",")[0].trim();
}
// High-contrast color for focused marker (stands out vs blues + warm marker palette)
const focusedMarkerMaterial = new THREE.MeshBasicMaterial({
  color: new THREE.Color("#00BF19"), // neon cyan
  side: THREE.DoubleSide,
});
function createTextSprite(text) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  canvas.width = 1024;
  canvas.height = 256;

  context.fillStyle = "rgba(0,0,0,0)";
  context.fillRect(0, 0, canvas.width, canvas.height);

  context.font = "bold 45px Arial";
  context.textAlign = "center";

  // viền đen
  context.strokeStyle = "#000";
  context.lineWidth = 10;
  context.strokeText(text, 512, 140);

  // chữ trắng
  context.fillStyle = "#fff";
  context.fillText(text, 512, 140);

  const texture = new THREE.CanvasTexture(canvas);

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
  });

  const sprite = new THREE.Sprite(material);

  sprite.renderOrder = 999;

  sprite.scale.set(70, 18, 1);

  return sprite;
}
function createSphereMarker(marker) {
  const group = new THREE.Group();

  const eventsAtLocation = marker.eventsCount || 1;

  const baseScale = 0.004;
  const sizeScale = baseScale + eventsAtLocation * 0.002;

  const size = Math.min(GLOBE_RADIUS * sizeScale, GLOBE_RADIUS * 0.04);

  const eventCategory = eventsAtLocation > 4 ? 5 : eventsAtLocation;

  const material = marker?.__isFocused
    ? focusedMarkerMaterial
    : markerMaterials[eventCategory];

  const geometry = new THREE.SphereGeometry(size, 16, 16);

  const sphere = new THREE.Mesh(geometry, material);

  group.add(sphere);
  console.log(marker.city);
  const fullLocation = marker.location || marker.city || "";

  const allowedVN = [
    "hà nội",
    "huế",
    "nghệ an",
    "bình định",
    "sài gòn",
    "tp hồ chí minh",
    "hồ chí minh",
    "cao bằng",
  ];

  const lower = fullLocation.toLowerCase();

  const isVietnam = lower.includes("việt nam") || lower.includes("vietnam");

  let labelText = formatLocation(fullLocation);

  if (isVietnam) {
    const allowed = allowedVN.some((c) => lower.includes(c));

    if (!allowed) {
      labelText = "";
    }
  }

  if (labelText) {
    const label = createTextSprite(labelText);

    const baseY = size + 10;

    // stack theo số event để tránh đè
    const stackIndex = Math.min(eventsAtLocation - 1, 4);

    const stackOffsets = [
      [0, baseY, 0],
      [0, baseY + 10, 0],
      [0, baseY + 20, 0],
      [0, baseY + 30, 0],
      [0, baseY + 40, 0],
    ];

    label.position.set(
      stackOffsets[stackIndex][0],
      stackOffsets[stackIndex][1],
      stackOffsets[stackIndex][2],
    );
    label.position.set(0, size + 1, 0);
    const worldPos = new THREE.Vector3();
    const surfaceNormal = new THREE.Vector3();
    const cameraDir = new THREE.Vector3();

    label.onBeforeRender = function (renderer, scene, camera) {
      // luôn quay mặt về camera
      this.quaternion.copy(camera.quaternion);

      this.getWorldPosition(worldPos);

      surfaceNormal.copy(worldPos).normalize();

      cameraDir.copy(camera.position).sub(worldPos).normalize();

      const dot = surfaceNormal.dot(cameraDir);

      // ẩn hiện bằng opacity thay vì visible
      this.material.opacity = dot > 0 ? 1 : 0;
    };

    group.add(label);
  }

  return group;
}

function formatLocation(location) {
  if (!location) return "";

  const parts = location.split(",").map((p) => p.trim());

  const country = parts[parts.length - 1];

  // Địa điểm ở Việt Nam
  if (
    country.toLowerCase() === "việt nam" ||
    country.toLowerCase() === "vietnam"
  ) {
    return parts[0];
  }

  // Nước ngoài thì hiện cả địa danh + quốc gia
  if (parts.length >= 2) {
    return `${parts[0]}, ${country}`;
  }

  return location;
}
function markerRenderer(marker) {
  return createSphereMarker(marker);
}

export default function Globe() {
  const globeEl = useRef();
  const [labelData, setLabelData] = useState([]);
  const [hasGlobeBackgroundTextureLoaded, setHasGlobeBackgroundTextureLoaded] =
    useState(false);
  const [hasGlobeCloudsTextureLoaded, setHasGlobeCloudsTextureLoaded] =
    useState(false);
  const [hasGlobeTextureLoaded, setHasGlobeTextureLoaded] = useState(false);
  const [textureLoadError, setTextureLoadError] = useState(false);
  const [{ config, focusedMarker, hasLoaded, markers, start }, dispatch] =
    useStateValue();

  // Debounce focus updates to ReactGlobe to prevent rapid focus changes from
  // overwhelming internal camera tweening (can cause "stuck" focus when user
  // switches events quickly). We only want the latest focus to win.
  const [globeFocus, setGlobeFocus] = useState(null);
  const focusDebounceTimerRef = useRef(null);

  useEffect(() => {
    if (
      hasGlobeBackgroundTextureLoaded &&
      hasGlobeCloudsTextureLoaded &&
      hasGlobeTextureLoaded
    ) {
      dispatch({ type: "LOADED" });
    }
  }, [
    dispatch,
    hasGlobeBackgroundTextureLoaded,
    hasGlobeCloudsTextureLoaded,
    hasGlobeTextureLoaded,
  ]);
  const filteredMarkers = useMemo(() => {
    if (!markers) return [];

    // 1. sort theo eventsCount giảm dần
    const sorted = [...markers].sort(
      (a, b) => (b.eventsCount || 1) - (a.eventsCount || 1),
    );

    // 2. chỉ lấy top 15–20% marker quan trọng
    const topN = Math.max(10, Math.floor(sorted.length * 0.2));

    return sorted.slice(0, topN);
  }, [markers]);
  // Removed global marker storage as it's not needed for the current implementation

  const { globeBackgroundTexture, globeCloudsTexture, globeTexture } = config;

  const isFocusing = focusedMarker;

  const coordinatesEqual = useCallback((a, b) => {
    if (!a || !b || a.length !== 2 || b.length !== 2) return false;
    return a[0] === b[0] && a[1] === b[1];
  }, []);

  const focusedTooltipText = useCallback(() => {
    if (!focusedMarker) return "";
    const city = focusedMarker.city || focusedMarker.location || "";
    return city;
  }, [focusedMarker]);

  const focusedLat = focusedMarker?.coordinates?.[0];
  const focusedLng = focusedMarker?.coordinates?.[1];

  useEffect(() => {
    // Clear any pending focus update.
    if (focusDebounceTimerRef.current) {
      clearTimeout(focusDebounceTimerRef.current);
      focusDebounceTimerRef.current = null;
    }

    // Unfocus should apply immediately.
    if (focusedLat == null || focusedLng == null) {
      setGlobeFocus(null);
      return;
    }

    // Small debounce so rapid event switching collapses to the latest focus.
    focusDebounceTimerRef.current = setTimeout(() => {
      setGlobeFocus([focusedLat, focusedLng]);
      focusDebounceTimerRef.current = null;
    }, 120);

    return () => {
      if (focusDebounceTimerRef.current) {
        clearTimeout(focusDebounceTimerRef.current);
        focusDebounceTimerRef.current = null;
      }
    };
  }, [focusedLat, focusedLng]);

  // react-globe only applies `markerRenderer` when markers are created.
  // Force recreate the focused-location marker by swapping its id.
  const renderMarkers = useMemo(() => {
    if (!start) return [];
    if (!markers || !Array.isArray(markers)) return [];
    if (!globeFocus) return markers;

    const focusedCoords = globeFocus;

    let swapped = false;
    const next = markers.map((m) => {
      if (swapped) return m;
      if (!coordinatesEqual(m.coordinates, focusedCoords)) return m;
      swapped = true;
      return {
        ...m,
        __isFocused: true,
        __originalId: m.id,
        id: `__focused__${m.id}`,
      };
    });

    // If no aggregated marker matched by coordinates, fall back to original markers.
    return swapped ? next : markers;
  }, [start, markers, globeFocus, coordinatesEqual]);

  const options = useMemo(() => {
    return {
      ...config.options,
      // Restore default clouds opacity so clouds are visible again
      globeCloudsOpacity: config.options?.globeCloudsOpacity,
      enableGlobeGlow: !isFocusing,
      enableCameraAutoRotate: start && !isFocusing,
      enableCameraRotate: start && !isFocusing,
      enableCameraZoom: start && !isFocusing, // Disable zoom when detail page is open
      enableDefocus: !isFocusing,
      enableMarkerTooltip: !isFocusing,
      // markerOffsetRadiusScale: offset from surface as fraction of globe radius (react-globe uses this, NOT markerAltitude)
      // 0 = exactly on surface, negative = slightly inside (e.g. -0.02 = ~2% inside)
      markerOffsetRadiusScale: -0.00001, // Slightly inside globe so markers sit flush with surface
      markerTooltipRenderer: (marker) => {
        // Return plain text without HTML tags
        const eventName =
          marker.eventName || marker.eventMeta || "Historical Event";
        const city = marker.city || "";
        return `${eventName} (${city})`;
      },
      markerRenderer: (marker) => markerRenderer(marker),
      markerLabel: (marker) => {
        if (isFocusing) return "";

        const allowedVN = [
          "hà nội",
          "huế",
          "nghệ an",
          "bình định",
          "sài gòn",
          "tp hồ chí minh",
          "cao bằng",
        ];

        const city = (marker.city || marker.location || "").toLowerCase();

        const isVietnam = city.includes("việt nam") || city.includes("vietnam");

        // 1. Nếu là VN nhưng KHÔNG nằm trong danh sách → ẩn label
        if (isVietnam) {
          const allowed = allowedVN.some((c) => city.includes(c));
          if (!allowed) return "";
        }

        // 2. giữ rule cũ cho marker nhỏ
        if ((marker.eventsCount || 1) < 2) return "";

        return marker.city;
      },
    };
  }, [config.options, isFocusing, start]);

  // Handle texture loading errors gracefully
  const handleTextureError = () => {
    setTextureLoadError(true);
    // Still dispatch loaded to allow the app to continue functioning
    dispatch({ type: "LOADED" });
  };

  return (
    <>
      <div className={hasLoaded ? undefined : "hidden"}>
        <div style={{ pointerEvents: isFocusing ? "none" : "auto" }}>
          <ReactGlobe
            ref={globeEl}
            globeBackgroundTexture={globeBackgroundTexture}
            globeCloudsTexture={globeCloudsTexture}
            globeTexture={globeTexture}
            height="100vh"
            focus={globeFocus}
            markers={renderMarkers}
            width="100vw"
            options={options}
            onClickMarker={(marker) => {
              if (isFocusing) return;
              // Dispatch focus action to show details panel
              dispatch({ type: "FOCUS", payload: marker });
            }}
            onGlobeTextureLoaded={() => setHasGlobeTextureLoaded(true)}
            onGlobeBackgroundTextureLoaded={() =>
              setHasGlobeBackgroundTextureLoaded(true)
            }
            onGlobeCloudsTextureLoaded={() =>
              setHasGlobeCloudsTextureLoaded(true)
            }
            onGlobeTextureError={handleTextureError}
            onGlobeBackgroundTextureError={handleTextureError}
            onGlobeCloudsTextureError={handleTextureError}
          />
        </div>
      </div>
      {focusedMarker && hasLoaded && (
        <div
          style={{
            position: "fixed",
            top: "45%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            padding: "8px 12px",
            background: "rgba(0, 0, 0, 0.7)",
            color: "#fff",
            borderRadius: 8,
            fontSize: 14,
            zIndex: 10001,
            pointerEvents: "none",
            maxWidth: "90vw",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
          title={focusedTooltipText()}
        >
          {focusedTooltipText()}
        </div>
      )}
      {!hasLoaded && !textureLoadError && (
        <Fade animationDuration={3000} className="cover" show={!hasLoaded} />
      )}
      {textureLoadError && (
        <div
          className="error-message"
          style={{
            position: "fixed",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            color: "white",
            fontSize: "18px",
            textAlign: "center",
            zIndex: 10000,
          }}
        >
          <p>
            Loading globe textures failed. Showing application with limited
            functionality.
          </p>
        </div>
      )}
    </>
  );
}
