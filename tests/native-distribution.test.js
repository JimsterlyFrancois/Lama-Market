import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const read=path=>readFile(new URL(path,import.meta.url),"utf8");
test("Android uses satellite GPS_PROVIDER without network or fused fallback",async()=>{
 const plugin=await read("../native/gps-satellite/android/src/main/java/ht/lamamarket/gpssatellite/GpsSatellitePlugin.java");
 const manifest=await read("../native/gps-satellite/android/src/main/AndroidManifest.xml");
 const config=JSON.parse(await read("../capacitor.config.json"));
 assert.match(plugin,/LocationManager\.GPS_PROVIDER/);assert.match(plugin,/ACCESS_FINE_LOCATION/);
 assert.match(plugin,/requestLocationUpdates\(/);assert.doesNotMatch(plugin,/NETWORK_PROVIDER|FUSED_PROVIDER/);
 assert.match(plugin,/openNavigation/);assert.match(plugin,/google\\.navigation/);
 assert.match(plugin,/location\.isMock\(\)|location\.isFromMockProvider\(\)/);
 assert.match(manifest,/android\.hardware\.location\.gps/);assert.equal(manifest.includes('android:required="true"'),false);
 assert.equal(config.server.url,"https://lama-market.vercel.app");
});
test("Windows package builds an NSIS setup executable",async()=>{
 const config=JSON.parse(await read("../src-tauri/tauri.conf.json"));
 const workflow=await read("../.github/workflows/windows-installer.yml");
 assert.equal(config.productName,"Lama Market");assert.equal(config.bundle.targets[0],"nsis");
 assert.deepEqual(config.bundle.icon,["icons/lama-market.ico"]);
 assert.deepEqual(config.bundle.windows.nsis,{installMode:"both"});
 assert.equal(config.app.windows[0].url,"https://lama-market.vercel.app");
 assert.match(workflow,/windows-latest/);assert.match(workflow,/desktop:build/);assert.match(workflow,/bundle\/nsis\/\*\.exe/);
});
test("CI workflows publish Android and Windows install artifacts",async()=>{
 const android=await read("../.github/workflows/android-apk.yml");
 const windows=await read("../.github/workflows/windows-installer.yml");
 assert.match(android,/assembleDebug/);assert.match(android,/app-debug\.apk/);assert.match(android,/upload-artifact@v4/);
 assert.match(windows,/upload-artifact@v4/);
});
