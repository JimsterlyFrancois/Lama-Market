export const MAX_GPS_ACCURACY_METERS = 1000;

export function getPositionAccuracy(position) {
  const accuracy = Number(position?.coords?.accuracy);
  return Number.isFinite(accuracy) && accuracy > 0 ? accuracy : null;
}

export function isPrecisePosition(position, maxAccuracyMeters = MAX_GPS_ACCURACY_METERS) {
  const accuracy = getPositionAccuracy(position);
  return accuracy !== null && accuracy <= maxAccuracyMeters;
}

export function formatPositionAccuracy(accuracyMeters) {
  const accuracy = Number(accuracyMeters);
  if (!Number.isFinite(accuracy) || accuracy <= 0) return "précision inconnue";
  return accuracy >= 1000
    ? "±" + (accuracy / 1000).toFixed(1) + " km"
    : "±" + Math.round(accuracy) + " m";
}

/**
 * Capture a position for the administration map preview.
 * Coordinates are surfaced as soon as the browser provides them; the best
 * available reading is returned after the precision threshold or timeout.
 * The caller must label coarse readings and obtain confirmation before saving.
 */
export function getPositionForPreview({
  maxAccuracyMeters = MAX_GPS_ACCURACY_METERS,
  timeoutMs = 25000,
  onPosition,
} = {}) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("La géolocalisation n'est pas disponible sur cet appareil."));
      return;
    }

    let watchId = null;
    let timeoutId = null;
    let bestPosition = null;
    let settled = false;

    const cleanup = () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };

    try {
      watchId = navigator.geolocation.watchPosition(
        (position) => {
          const latitude = Number(position?.coords?.latitude);
          const longitude = Number(position?.coords?.longitude);
          const accuracy = getPositionAccuracy(position);
          if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
              !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
              accuracy === null) return;

          if (!bestPosition || accuracy < getPositionAccuracy(bestPosition)) {
            bestPosition = position;
            try {
              onPosition?.(position);
            } catch {
              // A preview callback must never break the underlying GPS watch.
            }
          }

          if (accuracy <= maxAccuracyMeters) {
            finish(resolve, position);
          }
        },
        (error) => {
          if (error?.code === 1) {
            finish(reject, new Error(
              "Autorisez la localisation dans les réglages de l'appareil et du navigateur.",
            ));
          }
          // Keep waiting for a usable reading after transient GPS errors.
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
      );

      timeoutId = setTimeout(() => {
        if (bestPosition) {
          finish(resolve, bestPosition);
          return;
        }
        finish(reject, new Error(
          "Aucune coordonnée GPS n'a été reçue. Activez la localisation de l'appareil et réessayez.",
        ));
      }, timeoutMs);
    } catch {
      finish(reject, new Error(
        "Impossible de démarrer la géolocalisation. Vérifiez les autorisations du navigateur.",
      ));
    }
  });
}

/**
 * Wait for a recent, sufficiently precise browser location.
 * watchPosition lets the device improve an initial IP/Wi-Fi estimate instead
 * of immediately accepting a stale or city-level position.
 */
export function getPreciseCurrentPosition({
  maxAccuracyMeters = MAX_GPS_ACCURACY_METERS,
  timeoutMs = 25000,
} = {}) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("La géolocalisation GPS n'est pas disponible sur cet appareil."));
      return;
    }

    let watchId = null;
    let timeoutId = null;
    let bestPosition = null;
    let settled = false;

    const cleanup = () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };

    try {
      watchId = navigator.geolocation.watchPosition(
        (position) => {
          const accuracy = getPositionAccuracy(position);
          if (accuracy === null) return;

          if (!bestPosition || accuracy < getPositionAccuracy(bestPosition)) {
            bestPosition = position;
          }

          if (accuracy <= maxAccuracyMeters) {
            finish(resolve, position);
          }
        },
        (error) => {
          if (error?.code === 1) {
            finish(reject, new Error(
              "Autorisez la localisation précise dans les réglages de l'appareil et du navigateur.",
            ));
          }
          // Temporary POSITION_UNAVAILABLE/TIMEOUT errors do not discard a
          // better fix that may still arrive before the overall timeout.
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
      );

      timeoutId = setTimeout(() => {
        const accuracy = getPositionAccuracy(bestPosition);
        if (bestPosition && accuracy !== null) {
          finish(reject, new Error(
            "Le navigateur n'a fourni qu'une position approximative (" +
            formatPositionAccuracy(accuracy) +
            "). Activez la localisation précise ou utilisez un appareil avec GPS, puis réessayez.",
          ));
          return;
        }
        finish(reject, new Error(
          "Aucune position GPS fiable n'a été reçue. Activez la localisation de l'appareil et réessayez.",
        ));
      }, timeoutMs);
    } catch {
      finish(reject, new Error(
        "Impossible de démarrer la géolocalisation. Vérifiez les autorisations du navigateur.",
      ));
    }
  });
}


/** Keep the GPS watch alive while the in-app route is active. */
export async function watchCurrentPosition(onSuccess, onError, options = {}) {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    throw new Error("La géolocalisation GPS n'est pas disponible sur cet appareil.");
  }

  const watchId = navigator.geolocation.watchPosition(
    onSuccess,
    onError,
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15000,
      ...options,
    },
  );

  return () => navigator.geolocation.clearWatch(watchId);
}
