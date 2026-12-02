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
