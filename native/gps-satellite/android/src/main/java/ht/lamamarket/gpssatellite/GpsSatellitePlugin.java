package ht.lamamarket.gpssatellite;
import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.Intent;
import android.net.Uri;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@CapacitorPlugin(name="GpsSatellite",permissions={
  @Permission(alias="location",strings={Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION})
})
public class GpsSatellitePlugin extends Plugin {
  private final Map<String,LocationListener> activeListeners=new ConcurrentHashMap<>();

  @PluginMethod
  public void startWatching(PluginCall call) {
    if(!hasFineLocationPermission()) {
      requestPermissionForAlias("location",call,"locationPermissionCallback");
      return;
    }
    startGpsProvider(call);
  }

  @PermissionCallback
  private void locationPermissionCallback(PluginCall call) {
    if(!hasFineLocationPermission()) {
      call.reject("L'autorisation précise est obligatoire. Le mode approximatif ne sera pas utilisé.");
      return;
    }
    startGpsProvider(call);
  }

  private boolean hasFineLocationPermission() {
    return getContext().checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;
  }

  private void startGpsProvider(PluginCall call) {
    String watchId=call.getString("watchId");
    if(watchId==null||watchId.trim().isEmpty()){call.reject("Identifiant de suivi GPS manquant.");return;}
    LocationManager manager=(LocationManager)getContext().getSystemService(Context.LOCATION_SERVICE);
    if(manager==null||!manager.getAllProviders().contains(LocationManager.GPS_PROVIDER)){
      call.reject("Cet appareil ne fournit pas de fournisseur GPS satellite.");return;
    }
    try {
      if(!manager.isProviderEnabled(LocationManager.GPS_PROVIDER)){
        call.reject("Activez le GPS satellite dans les réglages de l'appareil.");return;
      }
      stopExistingWatch(watchId,manager);
      Integer requested=call.getInt("minTimeMs");
      long interval=requested==null?3000L:Math.max(1000L,Math.min(30000L,requested.longValue()));
      LocationListener listener=new LocationListener(){
        @Override public void onLocationChanged(Location location) {
          if(location==null||!LocationManager.GPS_PROVIDER.equals(location.getProvider()))return;
          if(Build.VERSION.SDK_INT>=31?location.isMock():location.isFromMockProvider())return;
          JSObject data=new JSObject();
          data.put("watchId",watchId);data.put("latitude",location.getLatitude());data.put("longitude",location.getLongitude());
          data.put("accuracy",location.hasAccuracy()?location.getAccuracy():1000000.0);
          data.put("altitude",location.hasAltitude()?location.getAltitude():JSObject.NULL);
          data.put("heading",location.hasBearing()?location.getBearing():JSObject.NULL);
          data.put("speed",location.hasSpeed()?location.getSpeed():JSObject.NULL);
          data.put("timestamp",location.getTime());data.put("provider",LocationManager.GPS_PROVIDER);
          notifyListeners("gpsLocation",data);
        }
        @Override public void onProviderDisabled(String provider) {
          if(LocationManager.GPS_PROVIDER.equals(provider))sendGpsError(watchId,1,"Le GPS satellite a été désactivé.");
        }
        @Override public void onProviderEnabled(String provider) { }
        @Override public void onStatusChanged(String provider,int status,Bundle extras) { }
      };
      activeListeners.put(watchId,listener);
      manager.requestLocationUpdates(LocationManager.GPS_PROVIDER,interval,0.0f,listener,Looper.getMainLooper());
      JSObject result=new JSObject();result.put("watchId",watchId);result.put("provider",LocationManager.GPS_PROVIDER);call.resolve(result);
    } catch(SecurityException e) {
      stopExistingWatch(watchId,manager);call.reject("L'autorisation précise est nécessaire pour le GPS satellite.",e);
    } catch(Exception e) {
      stopExistingWatch(watchId,manager);call.reject("Impossible de démarrer le GPS satellite.",e);
    }
  }

  @PluginMethod
  public void openNavigation(PluginCall call) {
    String destination = call.getString("destination");
    if (destination == null || destination.trim().isEmpty()) {
      call.reject("Destination GPS manquante.");
      return;
    }
    try {
      Uri navigationUri = Uri.parse("google.navigation:q=" + Uri.encode(destination.trim()));
      Intent intent = new Intent(Intent.ACTION_VIEW, navigationUri);
      if (intent.resolveActivity(getContext().getPackageManager()) == null) {
        Uri mapUri = Uri.parse("geo:0,0?q=" + Uri.encode(destination.trim()));
        intent = new Intent(Intent.ACTION_VIEW, mapUri);
      }
      if (intent.resolveActivity(getContext().getPackageManager()) == null) {
        call.reject("Aucune application de navigation GPS n'est installée sur cet appareil.");
        return;
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      getContext().startActivity(intent);
      JSObject result = new JSObject();
      result.put("opened", true);
      result.put("destination", destination.trim());
      call.resolve(result);
    } catch (Exception error) {
      call.reject("Impossible d'ouvrir l'application de navigation GPS.", error);
    }
  }

  @PluginMethod
  public void stopWatching(PluginCall call) {
    String watchId=call.getString("watchId");
    LocationManager manager=(LocationManager)getContext().getSystemService(Context.LOCATION_SERVICE);
    if(manager!=null&&watchId!=null)stopExistingWatch(watchId,manager);
    call.resolve();
  }
  private void stopExistingWatch(String id,LocationManager manager) {
    LocationListener listener=activeListeners.remove(id);
    if(listener!=null)try{manager.removeUpdates(listener);}catch(SecurityException ignored){}
  }
  private void sendGpsError(String id,int code,String message) {
    JSObject data=new JSObject();data.put("watchId",id);data.put("code",code);data.put("message",message);notifyListeners("gpsError",data);
  }
}
