export function calculateDistanceMeters(from, to) {
  const lat1 = Number(from?.latitude);
  const lon1 = Number(from?.longitude);
  const lat2 = Number(to?.latitude);
  const lon2 = Number(to?.longitude);
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite) ||
      Math.abs(lat1) > 90 || Math.abs(lat2) > 90 ||
      Math.abs(lon1) > 180 || Math.abs(lon2) > 180) {
    throw new Error("Coordonnées GPS invalides.");
  }
  const radians = (degrees) => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function fetchDrivingRoute(origin, destination, fetchImpl = fetch) {
  const values = [
    Number(origin?.latitude), Number(origin?.longitude),
    Number(destination?.latitude), Number(destination?.longitude),
  ];
  if (!values.every(Number.isFinite) ||
      Math.abs(values[0]) > 90 || Math.abs(values[2]) > 90 ||
      Math.abs(values[1]) > 180 || Math.abs(values[3]) > 180) {
    throw new Error("Impossible de calculer le trajet : coordonnées GPS invalides.");
  }

  const coordinates = values[1] + "," + values[0] + ";" + values[3] + "," + values[2];
  const url = "https://router.project-osrm.org/route/v1/driving/" + coordinates +
    "?overview=full&geometries=geojson&steps=false";
  const response = await fetchImpl(url, { headers: { Accept: "application/json" } });
  if (!response?.ok) {
    throw new Error("Le calcul de l'itinéraire est momentanément indisponible. Vérifiez Internet et réessayez.");
  }
  const data = await response.json();
  const bestRoute = data?.code === "Ok" ? data.routes?.[0] : null;
  const points = bestRoute?.geometry?.coordinates;
  if (!bestRoute || !Array.isArray(points) || points.length < 2 ||
      !Number.isFinite(Number(bestRoute.distance)) || !Number.isFinite(Number(bestRoute.duration))) {
    throw new Error("Aucun itinéraire routier n'a été trouvé entre votre position et Lama Market.");
  }

  return {
    distanceMeters: Number(bestRoute.distance),
    durationSeconds: Number(bestRoute.duration),
    coordinates: points.map(([longitude, latitude]) => [Number(latitude), Number(longitude)]),
  };
}
