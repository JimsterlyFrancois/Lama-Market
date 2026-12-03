export const MAX_GPS_ACCURACY_METERS = 1000;
export function getPositionAccuracy(position) {
  const accuracy=Number(position?.coords?.accuracy);
  return Number.isFinite(accuracy)&&accuracy>0?accuracy:null;
}
export function isPrecisePosition(position,maxAccuracyMeters=MAX_GPS_ACCURACY_METERS) {
  const accuracy=getPositionAccuracy(position);
  return accuracy!==null&&accuracy<=maxAccuracyMeters;
}
export function formatPositionAccuracy(accuracyMeters) {
  const accuracy=Number(accuracyMeters);
  if(!Number.isFinite(accuracy)||accuracy<=0)return "précision inconnue";
  return accuracy>=1000?"±"+(accuracy/1000).toFixed(1)+" km":"±"+Math.round(accuracy)+" m";
}
function toNativePosition(event) {
  return {coords:{
    latitude:Number(event.latitude),longitude:Number(event.longitude),accuracy:Number(event.accuracy),
    altitude:Number.isFinite(Number(event.altitude))?Number(event.altitude):null,altitudeAccuracy:null,
    heading:Number.isFinite(Number(event.heading))?Number(event.heading):null,
    speed:Number.isFinite(Number(event.speed))?Number(event.speed):null,
  },timestamp:Number(event.timestamp)||Date.now()};
}

/** Android APK: native GPS_PROVIDER only. Browser builds use the OS browser provider. */
async function startPositionWatch(onSuccess,onError,options={}) {
  let nativeAndroid=false;
  try {
    const {Capacitor}=await import("@capacitor/core");
    nativeAndroid=Capacitor.isNativePlatform()&&Capacitor.getPlatform()==="android";
  } catch { nativeAndroid=false; }

  if(nativeAndroid) {
    const {GpsSatellite}=await import("lama-market-gps-satellite");
    const watchId="lama-gps-"+Date.now()+"-"+Math.random().toString(36).slice(2);
    let active=true,locationHandle,errorHandle;
    const removeListeners=async()=>{try{await locationHandle?.remove();}catch{} try{await errorHandle?.remove();}catch{}};
    locationHandle=await GpsSatellite.addListener("gpsLocation",event=>{
      if(active&&event?.watchId===watchId)onSuccess(toNativePosition(event));
    });
    errorHandle=await GpsSatellite.addListener("gpsError",event=>{
      if(active&&event?.watchId===watchId)onError({code:Number(event.code)||2,message:event.message||"Signal GPS indisponible."});
    });
    try {
      await GpsSatellite.startWatching({watchId,minTimeMs:Math.max(1000,Number(options.minimumUpdateIntervalMs)||3000)});
    } catch(error) {
      active=false;await removeListeners();
      throw new Error(error?.message||"Impossible de démarrer le GPS satellite de cet appareil.");
    }
    return async()=>{
      if(!active)return;active=false;
      try{await GpsSatellite.stopWatching({watchId});}catch{}
      await removeListeners();
    };
  }
  if(typeof navigator==="undefined"||!navigator.geolocation)throw new Error("La géolocalisation n'est pas disponible sur cet appareil.");
  const watchId=navigator.geolocation.watchPosition(onSuccess,onError,options);
  return ()=>navigator.geolocation.clearWatch(watchId);
}
export function watchCurrentPosition(onSuccess,onError,options={}) {
  return startPositionWatch(onSuccess,onError,options);
}
export function getPositionForPreview({maxAccuracyMeters=MAX_GPS_ACCURACY_METERS,timeoutMs=25000,onPosition}={}) {
  return new Promise((resolve,reject)=>{
    let stopWatching=null,timeoutId=null,bestPosition=null,settled=false;
    const cleanup=()=>{if(timeoutId!==null)clearTimeout(timeoutId);if(stopWatching)void stopWatching();};
    const finish=(callback,value)=>{if(settled)return;settled=true;cleanup();callback(value);};
    timeoutId=setTimeout(()=>{
      if(bestPosition){finish(resolve, bestPosition);return;}
      finish(reject,new Error("Aucun signal GPS n'a été reçu. Activez le GPS de l'appareil, sortez à ciel ouvert et réessayez."));
    },timeoutMs);
    startPositionWatch(position=>{
      const lat=Number(position?.coords?.latitude),lon=Number(position?.coords?.longitude),accuracy=getPositionAccuracy(position);
      if(!Number.isFinite(lat)||lat < -90||lat>90||!Number.isFinite(lon)||lon < -180||lon>180||accuracy===null)return;
      if(!bestPosition||accuracy<getPositionAccuracy(bestPosition)){
        bestPosition=position;try{onPosition?.(position);}catch{}
      }
      if (accuracy <= maxAccuracyMeters)finish(resolve,position);
    },error=>{
      if(error?.code===1)finish(reject,new Error(error?.message||"Autorisez la localisation précise dans les réglages de l'appareil."));
    },{ enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs })
    .then(stop=>{if(settled)void stop();else stopWatching=stop;})
    .catch(error=>finish(reject,new Error(error?.message||"Impossible de démarrer le GPS de l'appareil.")));
  });
}
export function getPreciseCurrentPosition({maxAccuracyMeters=MAX_GPS_ACCURACY_METERS,timeoutMs=25000}={}) {
  return new Promise((resolve,reject)=>{
    let stopWatching=null,timeoutId=null,bestPosition=null,settled=false;
    const cleanup=()=>{if(timeoutId!==null)clearTimeout(timeoutId);if(stopWatching)void stopWatching();};
    const finish=(callback,value)=>{if(settled)return;settled=true;cleanup();callback(value);};
    timeoutId=setTimeout(()=>{
      const accuracy=getPositionAccuracy(bestPosition);
      if(bestPosition&&accuracy!==null){
        finish(reject,new Error("La position reçue est trop approximative ("+formatPositionAccuracy(accuracy)+"). Attendez un meilleur signal GPS ou réessayez à ciel ouvert."));
        return;
      }
      finish(reject,new Error("Aucun signal GPS fiable n'a été reçu. Activez le GPS de l'appareil et réessayez."));
    },timeoutMs);
    startPositionWatch(position=>{
      const accuracy=getPositionAccuracy(position);if(accuracy===null)return;
      if(!bestPosition||accuracy<getPositionAccuracy(bestPosition))bestPosition=position;
      if(accuracy<=maxAccuracyMeters)finish(resolve,position);
    },error=>{
      if(error?.code===1)finish(reject,new Error(error?.message||"Autorisez la localisation précise dans les réglages de l'appareil."));
    },{ enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs, minimumUpdateIntervalMs: 3000 })
    .then(stop=>{if(settled)void stop();else stopWatching=stop;})
    .catch(error=>finish(reject,new Error(error?.message||"Impossible de démarrer le GPS de l'appareil.")));
  });
}


async function openNativeNavigation(destination) {
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return false;
    const { GpsSatellite } = await import("lama-market-gps-satellite");
    await GpsSatellite.openNavigation({ destination });
    return true;
  } catch {
    return false;
  }
}

export async function openNavigationToCoordinates(latitude, longitude, label = "Destination", origin = null) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error("Les coordonnées de destination ne sont pas valides.");
  }
  const destination = lat + "," + lon;
  if (await openNativeNavigation(destination)) return true;

  const url = new URL("https://www.google.com/maps/dir/");
  url.searchParams.set("api", "1");
  url.searchParams.set("destination", destination);
  url.searchParams.set("travelmode", "driving");
  if (origin && Number.isFinite(Number(origin.latitude)) && Number.isFinite(Number(origin.longitude))) {
    url.searchParams.set("origin", Number(origin.latitude) + "," + Number(origin.longitude));
  }
  window.location.assign(url.toString());
  return true;
}

export async function openNavigationToAddress(address) {
  const destination = String(address || "").trim();
  if (!destination) throw new Error("L'adresse du destinataire est manquante.");
  if (await openNativeNavigation(destination)) return true;

  const url = new URL("https://www.google.com/maps/dir/");
  url.searchParams.set("api", "1");
  url.searchParams.set("destination", destination);
  url.searchParams.set("travelmode", "driving");
  window.location.assign(url.toString());
  return true;
}
