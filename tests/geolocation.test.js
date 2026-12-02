import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_GPS_ACCURACY_METERS,
  formatPositionAccuracy,
  getPositionAccuracy,
  getPositionForPreview,
  isPrecisePosition,
  watchCurrentPosition,
} from "../src/lib/geolocation.js";

test("accepts only measured and sufficiently precise positions", () => {
  assert.equal(MAX_GPS_ACCURACY_METERS, 1000);
  assert.equal(isPrecisePosition({ coords: { accuracy: 85 } }), true);
  assert.equal(isPrecisePosition({ coords: { accuracy: 1000 } }), true);
  assert.equal(isPrecisePosition({ coords: { accuracy: 1200 } }), false);
  assert.equal(isPrecisePosition({ coords: {} }), false);
  assert.equal(isPrecisePosition(null), false);
});

test("formats GPS accuracy for clear user feedback", () => {
  assert.equal(getPositionAccuracy({ coords: { accuracy: 72.4 } }), 72.4);
  assert.equal(getPositionAccuracy({ coords: { accuracy: 0 } }), null);
  assert.equal(formatPositionAccuracy(72.4), "±72 m");
  assert.equal(formatPositionAccuracy(12500), "±12.5 km");
});

test("admin preview surfaces the best available browser reading even when it is approximate", async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const seen = [];
  let clearedWatchId = null;
  const approximate = { coords: { latitude: 19.75, longitude: -72.2, accuracy: 6400 } };

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      geolocation: {
        watchPosition(onSuccess, _onError, options) {
          assert.equal(options.enableHighAccuracy, true);
          assert.equal(options.maximumAge, 0);
          queueMicrotask(() => onSuccess(approximate));
          return 91;
        },
        clearWatch(id) {
          clearedWatchId = id;
        },
      },
    },
  });

  try {
    const result = await getPositionForPreview({
      timeoutMs: 15,
      onPosition: (position) => seen.push(position),
    });
    assert.equal(result, approximate);
    assert.deepEqual(seen, [approximate]);
    assert.equal(clearedWatchId, 91);
    assert.equal(isPrecisePosition(result), false);
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  }
});

test("admin preview stops early when a sufficiently accurate fix arrives", async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const precise = { coords: { latitude: 19.75, longitude: -72.2, accuracy: 85 } };
  let clearedWatchId = null;

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      geolocation: {
        watchPosition(onSuccess) {
          queueMicrotask(() => onSuccess(precise));
          return 37;
        },
        clearWatch(id) {
          clearedWatchId = id;
        },
      },
    },
  });

  try {
    const result = await getPositionForPreview({ timeoutMs: 1000 });
    assert.equal(result, precise);
    assert.equal(clearedWatchId, 37);
    assert.equal(isPrecisePosition(result), true);
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  }
});

test("watchCurrentPosition preserves browser geolocation outside native Android", async () => {
  const previousNavigator=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const reading={coords:{latitude:19.75,longitude:-72.2,accuracy:620}};
  let deliver,cleared=null;
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{geolocation:{
    watchPosition(onSuccess,_onError,options){assert.equal(options.enableHighAccuracy,true);deliver=onSuccess;return 41;},
    clearWatch(id){cleared=id;}
  }}});
  try{
    let received=null;
    const stop=await watchCurrentPosition(position=>{received=position;},()=>{},{enableHighAccuracy:true,maximumAge:0});
    deliver(reading);assert.equal(received,reading);stop();assert.equal(cleared,41);
  }finally{
    if(previousNavigator)Object.defineProperty(globalThis,"navigator",previousNavigator);
    else delete globalThis.navigator;
  }
});
