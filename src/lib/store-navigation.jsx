import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronDown,
  Clock3,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  Route as RouteIcon,
  X,
} from "lucide-react";
import {
  formatPositionAccuracy,
  getPreciseCurrentPosition,
  watchCurrentPosition,
} from "./geolocation";
import { calculateDistanceMeters, fetchDrivingRoute } from "./store-route";

const StoreNavigationContext = createContext(null);

function validPoint(point) {
  const latitude = Number(point?.latitude);
  const longitude = Number(point?.longitude);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function toPoint(position) {
  return {
    latitude: Number(position.coords.latitude),
    longitude: Number(position.coords.longitude),
    accuracy: Number(position.coords.accuracy),
  };
}

function formatDistance(meters) {
  const value = Number(meters);
  if (!Number.isFinite(value) || value < 0) return "—";
  return value >= 1000 ? (value / 1000).toFixed(1).replace(".", ",") + " km" :
    Math.round(value) + " m";
}

function formatDuration(seconds) {
  const minutes = Math.max(1, Math.round(Number(seconds) / 60));
  if (!Number.isFinite(minutes)) return "—";
  if (minutes < 60) return minutes + " min";
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours + " h" + (remainder ? " " + remainder + " min" : "");
}

function ensureLeaflet() {
  if (typeof window !== "undefined" && window.L) return Promise.resolve(window.L);
  if (typeof document === "undefined") return Promise.reject(new Error("La carte nécessite un navigateur."));

  let css = document.querySelector("link[data-lama-leaflet-css]");
  if (!css) {
    css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
    css.dataset.lamaLeafletCss = "true";
    document.head.appendChild(css);
  }

  return new Promise((resolve, reject) => {
    let script = document.querySelector("script[data-lama-leaflet-script]");
    if (script?.dataset.loaded === "true" && window.L) {
      resolve(window.L);
      return;
    }
    if (!script) {
      script = document.createElement("script");
      script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      script.async = true;
      script.dataset.lamaLeafletScript = "true";
      document.head.appendChild(script);
    }
    const timer = window.setTimeout(() => reject(new Error("La bibliothèque cartographique ne répond pas.")), 12000);
    script.addEventListener("load", () => {
      window.clearTimeout(timer);
      script.dataset.loaded = "true";
      if (window.L) resolve(window.L);
      else reject(new Error("La carte n'a pas pu être initialisée."));
    }, { once: true });
    script.addEventListener("error", () => {
      window.clearTimeout(timer);
      reject(new Error("Impossible de charger la carte. Vérifiez votre connexion Internet."));
    }, { once: true });
    if (window.L) {
      window.clearTimeout(timer);
      script.dataset.loaded = "true";
      resolve(window.L);
    }
  });
}

function LeafletRouteMap({ origin, currentPosition, destination, route }) {
  const elementRef = useRef(null);
  const mapRef = useRef(null);
  const userMarkerRef = useRef(null);
  const destinationMarkerRef = useRef(null);
  const routeLineRef = useRef(null);
  const valuesRef = useRef({ origin, currentPosition, destination, route });
  valuesRef.current = { origin, currentPosition, destination, route };

  useEffect(() => {
    let disposed = false;
    let mapInstance = null;

    ensureLeaflet().then((L) => {
      if (disposed || !elementRef.current) return;
      const values = valuesRef.current;
      const centerPoint = values.currentPosition || values.origin || values.destination;
      mapInstance = L.map(elementRef.current, {
        zoomControl: true,
        scrollWheelZoom: true,
        preferCanvas: true,
      }).setView([centerPoint.latitude, centerPoint.longitude], 14);

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap",
      }).addTo(mapInstance);

      mapRef.current = mapInstance;
      syncMapLayers(L, mapInstance, values, {
        userMarkerRef,
        destinationMarkerRef,
        routeLineRef,
      }, true);
      window.setTimeout(() => mapInstance?.invalidateSize(), 180);
    }).catch((error) => {
      if (!disposed && elementRef.current) {
        elementRef.current.dataset.mapError = error.message || "Carte indisponible.";
      }
    });

    return () => {
      disposed = true;
      if (mapInstance) mapInstance.remove();
      mapRef.current = null;
      userMarkerRef.current = null;
      destinationMarkerRef.current = null;
      routeLineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const L = typeof window !== "undefined" ? window.L : null;
    if (!map || !L) return;
    syncMapLayers(L, map, { origin, currentPosition, destination, route }, {
      userMarkerRef,
      destinationMarkerRef,
      routeLineRef,
    }, false);
  }, [origin, currentPosition, destination, route]);

  const recenterMap = () => {
    const point = valuesRef.current.currentPosition || valuesRef.current.origin;
    if (mapRef.current && point) {
      mapRef.current.setView([point.latitude, point.longitude], Math.max(mapRef.current.getZoom(), 15));
    }
  };

  return (
    <>
      <div className="lama-route-map" ref={elementRef} aria-label="Carte et itinéraire vers Lama Market" />
      <button type="button" className="lama-route-recenter" onClick={recenterMap} aria-label="Recentrer sur ma position">
        <LocateFixed size={19} />
      </button>
    </>
  );
}

function syncMapLayers(L, map, values, refs, fitRoute) {
  const point = values.currentPosition || values.origin;
  const userIcon = L.divIcon({
    className: "lama-map-marker",
    html: '<span class="lama-map-user-dot"></span>',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
  const destinationIcon = L.divIcon({
    className: "lama-map-marker",
    html: '<span class="lama-map-destination-dot"></span>',
    iconSize: [32, 38],
    iconAnchor: [16, 34],
  });

  if (point && validPoint(point)) {
    if (!refs.userMarkerRef.current) {
      refs.userMarkerRef.current = L.marker([point.latitude, point.longitude], { icon: userIcon })
        .addTo(map).bindPopup("Votre position");
      fitRoute = true;
    } else {
      refs.userMarkerRef.current.setLatLng([point.latitude, point.longitude]);
    }
  }

  if (values.destination && validPoint(values.destination)) {
    if (!refs.destinationMarkerRef.current) {
      refs.destinationMarkerRef.current = L.marker(
        [values.destination.latitude, values.destination.longitude],
        { icon: destinationIcon },
      ).addTo(map).bindPopup("Lama Market");
      fitRoute = true;
    } else {
      refs.destinationMarkerRef.current.setLatLng([
        values.destination.latitude,
        values.destination.longitude,
      ]);
    }
  }

  const routeKey = values.route?.coordinates?.length > 1 ?
    JSON.stringify(values.route.coordinates) : "";
  const previousRouteKey = refs.routeLineRef.current?._lamaRouteKey || "";
  if (routeKey !== previousRouteKey) {
    if (refs.routeLineRef.current) map.removeLayer(refs.routeLineRef.current);
    refs.routeLineRef.current = null;
    if (routeKey) {
      const line = L.polyline(values.route.coordinates, {
        color: "#176b45",
        weight: 6,
        opacity: 0.88,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(map);
      line._lamaRouteKey = routeKey;
      refs.routeLineRef.current = line;
      fitRoute = true;
    }
  }

  if (fitRoute && refs.userMarkerRef.current && refs.destinationMarkerRef.current) {
    const bounds = L.latLngBounds([
      refs.userMarkerRef.current.getLatLng(),
      refs.destinationMarkerRef.current.getLatLng(),
    ]);
    if (refs.routeLineRef.current) bounds.extend(refs.routeLineRef.current.getBounds());
    map.fitBounds(bounds.pad(0.16), { maxZoom: 16 });
  }
}

export function StoreNavigationProvider({ children }) {
  const [destination, setDestination] = useState(null);
  const [origin, setOrigin] = useState(null);
  const [currentPosition, setCurrentPosition] = useState(null);
  const [route, setRoute] = useState(null);
  const [status, setStatus] = useState("idle");
  const [isMapOpen, setIsMapOpen] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isCalculating, setIsCalculating] = useState(false);
  const [routeMessage, setRouteMessage] = useState("");
  const [gpsMessage, setGpsMessage] = useState("");
  const rerouteRef = useRef({ point: null, at: 0 });
  const rerouteBusyRef = useRef(false);

  const openMapPreview = useCallback(async (store) => {
    if (!validPoint(store)) throw new Error("La position officielle de Lama Market est invalide.");
    setDestination({
      latitude: Number(store.latitude),
      longitude: Number(store.longitude),
      label: store.label || "Lama Market",
    });
    setOrigin(null);
    setCurrentPosition(null);
    setRoute(null);
    setStatus("preview");
    setRouteMessage("");
    setGpsMessage("");
    setIsMapOpen(true);
    setIsPreparing(true);

    try {
      const position = await getPreciseCurrentPosition();
      const point = toPoint(position);
      setOrigin(point);
      setCurrentPosition(point);
      setGpsMessage("Position GPS confirmée (" + formatPositionAccuracy(point.accuracy) + ").");
    } catch (error) {
      setGpsMessage(error?.message || "Position GPS indisponible. Réessayez à ciel ouvert.");
    } finally {
      setIsPreparing(false);
    }
  }, []);

  const startNavigation = useCallback(async () => {
    if (!destination || !validPoint(destination)) {
      setRouteMessage("La destination de Lama Market est introuvable.");
      return;
    }
    setStatus("starting");
    setIsCalculating(true);
    setRouteMessage("Calcul de la distance et de l'itinéraire…");
    try {
      const position = await getPreciseCurrentPosition();
      const point = toPoint(position);
      setOrigin(point);
      setCurrentPosition(point);
      const calculatedRoute = await fetchDrivingRoute(point, destination);
      setRoute(calculatedRoute);
      setStatus("active");
      setRouteMessage("");
      setGpsMessage("Suivi GPS actif dans Lama Market.");
      rerouteRef.current = { point, at: Date.now() };
      setIsMapOpen(true);
    } catch (error) {
      setStatus("preview");
      setRouteMessage(error?.message || "Le trajet n'a pas pu être calculé. Réessayez.");
    } finally {
      setIsCalculating(false);
    }
  }, [destination]);

  const stopNavigation = useCallback(() => {
    setStatus("idle");
    setDestination(null);
    setOrigin(null);
    setCurrentPosition(null);
    setRoute(null);
    setRouteMessage("");
    setGpsMessage("");
    setIsMapOpen(false);
    setIsPreparing(false);
    setIsCalculating(false);
  }, []);

  const showMap = useCallback(() => setIsMapOpen(true), []);
  const minimizeMap = useCallback(() => setIsMapOpen(false), []);

  useEffect(() => {
    if (status !== "active") return undefined;
    let alive = true;
    let stopWatching = null;

    watchCurrentPosition((position) => {
      const point = toPoint(position);
      if (!validPoint(point)) return;
      setCurrentPosition(point);
      setGpsMessage("GPS actif (" + formatPositionAccuracy(point.accuracy) + ").");
    }, (error) => {
      if (error?.code === 1) {
        setGpsMessage("Autorisez la localisation précise pour actualiser votre trajet.");
      }
    }, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15000,
      minimumUpdateIntervalMs: 3000,
    }).then((stop) => {
      if (!alive) void stop();
      else stopWatching = stop;
    }).catch((error) => {
      setGpsMessage(error?.message || "Le suivi GPS est momentanément indisponible.");
    });

    return () => {
      alive = false;
      if (stopWatching) void stopWatching();
    };
  }, [status]);

  useEffect(() => {
    if (status !== "active" || !currentPosition || !destination || rerouteBusyRef.current) return;
    const previous = rerouteRef.current;
    if (!previous.point) {
      rerouteRef.current = { point: currentPosition, at: Date.now() };
      return;
    }
    const moved = calculateDistanceMeters(previous.point, currentPosition);
    const elapsed = Date.now() - previous.at;
    if (moved < 250 || elapsed < 25000) return;

    rerouteRef.current = { point: currentPosition, at: Date.now() };
    rerouteBusyRef.current = true;
    setIsCalculating(true);
    fetchDrivingRoute(currentPosition, destination).then((nextRoute) => {
      setRoute(nextRoute);
      setRouteMessage("");
    }).catch(() => {
      setRouteMessage("Mise à jour de l'itinéraire indisponible. Le GPS continue de suivre votre position.");
    }).finally(() => {
      rerouteBusyRef.current = false;
      setIsCalculating(false);
    });
  }, [status, currentPosition, destination]);

  const value = useMemo(() => ({
    openMapPreview,
    isPreparing,
    isActive: status === "active",
    showMap,
  }), [openMapPreview, isPreparing, status, showMap]);

  return (
    <StoreNavigationContext.Provider value={value}>
      {children}
      {status !== "idle" && destination && (
        <>
          {isMapOpen ? (
            <div className="lama-route-overlay" role="dialog" aria-modal="true" aria-label="Itinéraire vers Lama Market">
              <section className="lama-route-sheet">
                <header className="lama-route-header">
                  <div className="lama-route-brand">
                    <span><MapPin size={18} /></span>
                    <div><strong>Vers Lama Market</strong><small>{status === "active" ? "Trajet en cours" : "Préparation du trajet"}</small></div>
                  </div>
                  {status === "active" ? (
                    <button type="button" className="lama-route-icon-button" onClick={minimizeMap} aria-label="Réduire la carte et continuer dans Lama Market"><ChevronDown size={21} /></button>
                  ) : (
                    <button type="button" className="lama-route-icon-button" onClick={stopNavigation} disabled={isCalculating} aria-label="Fermer la carte"><X size={21} /></button>
                  )}
                </header>
                <div className="lama-route-map-stage">
                  <LeafletRouteMap origin={origin} currentPosition={currentPosition} destination={destination} route={route} />
                  {!origin && (
                    <div className="lama-route-map-notice">
                      <LocateFixed size={19} />
                      <span>{isPreparing ? "Recherche de votre position GPS…" : "Activez le GPS pour afficher votre position sur la carte."}</span>
                    </div>
                  )}
                </div>
                <div className="lama-route-info">
                  {status === "active" && route ? (
                    <div className="lama-route-metrics">
                      <div><small>Distance routière</small><strong>{formatDistance(route.distanceMeters)}</strong></div>
                      <div><small>Durée estimée</small><strong>{formatDuration(route.durationSeconds)}</strong></div>
                      <div><small>Position GPS</small><strong>{currentPosition ? formatPositionAccuracy(currentPosition.accuracy) : "En attente"}</strong></div>
                    </div>
                  ) : (
                    <div className="lama-route-preview-copy">
                      <strong>Votre position → Lama Market</strong>
                      <span>{origin ? "Votre position et la boutique sont affichées sur la carte." : "La carte est ouverte. La position GPS sera ajoutée dès que le signal sera disponible."}</span>
                    </div>
                  )}
                  {(routeMessage || gpsMessage) && (
                    <p className="lama-route-message" role="status">{routeMessage || gpsMessage}</p>
                  )}
                  {isCalculating && status === "active" && <p className="lama-route-updating"><RefreshCw size={14} /> Actualisation de l'itinéraire…</p>}
                  <div className="lama-route-actions">
                    {status !== "active" ? (
                      <button type="button" className="lama-route-start-button" onClick={startNavigation} disabled={isCalculating || isPreparing}>
                        {isCalculating ? <RefreshCw size={17} className="is-spinning" /> : <Navigation size={17} />}
                        {isCalculating ? "Calcul en cours…" : "Commencer"}
                      </button>
                    ) : (
                      <>
                        <button type="button" className="lama-route-start-button" onClick={minimizeMap}>
                          <Check size={17} /> Réduire et continuer dans Lama Market
                        </button>
                        <button type="button" className="lama-route-end-button" onClick={stopNavigation}>Terminer le trajet</button>
                      </>
                    )}
                    {status === "preview" && !origin && (
                      <button type="button" className="lama-route-retry-button" onClick={() => void openMapPreview(destination)} disabled={isPreparing}>
                        <LocateFixed size={16} /> Actualiser ma position
                      </button>
                    )}
                  </div>
                  <p className="lama-route-footnote">La carte et le suivi restent dans Lama Market. Vous pouvez réduire cette fenêtre et consulter les autres onglets sans arrêter le trajet.</p>
                </div>
              </section>
            </div>
          ) : status === "active" ? (
            <div className="lama-route-dock">
              <button type="button" onClick={showMap} className="lama-route-dock-main">
                <span className="lama-route-dock-icon"><Navigation size={18} /></span>
                <span><strong>Trajet en cours vers Lama Market</strong><small>{route ? formatDistance(route.distanceMeters) + " · " + formatDuration(route.durationSeconds) : "GPS actif"}</small></span>
                <RouteIcon size={18} />
              </button>
              <button type="button" className="lama-route-dock-stop" onClick={stopNavigation} aria-label="Terminer le trajet">×</button>
            </div>
          ) : null}
        </>
      )}
    </StoreNavigationContext.Provider>
  );
}

export function useStoreNavigation() {
  const value = useContext(StoreNavigationContext);
  if (!value) throw new Error("useStoreNavigation doit être utilisé dans StoreNavigationProvider.");
  return value;
}
