/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-7e5eb42b'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "c64b255d6d6bfd2aae5b64d2d5b886d0"
  }, {
    "url": "pwa-512x512.png",
    "revision": "bf469d3e9a21cc23b0dad17295e1517d"
  }, {
    "url": "pwa-192x192.png",
    "revision": "f089febd24966c2a3c3f0ed8868c4cad"
  }, {
    "url": "index.html",
    "revision": "dcc522e1cf135df1b2b9ac1215e7d0a0"
  }, {
    "url": "icon.svg",
    "revision": "8518bfa2a8dd694fe335ef0a61e04d6e"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/web-Wp9cd8ap.js",
    "revision": null
  }, {
    "url": "assets/web-BJqXzYEB.js",
    "revision": null
  }, {
    "url": "assets/purify.es-B_dfWLHp.js",
    "revision": null
  }, {
    "url": "assets/index.es-_N09ASD-.js",
    "revision": null
  }, {
    "url": "assets/index-Bc4azxXn.js",
    "revision": null
  }, {
    "url": "assets/index-BIoEThjo.css",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-latin-ext-600-normal-DjDAeNQD.woff2",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-latin-ext-600-normal-DT29Q8HW.woff",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-latin-ext-400-normal-BpLfq-63.woff2",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-latin-ext-400-normal-BeVLg08x.woff",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-latin-600-normal-KrqB56Mw.woff2",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-latin-600-normal-Dk5eISD_.woff",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-latin-400-normal-CFZh1unN.woff",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-latin-400-normal-Bo5KPYvw.woff2",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-arabic-600-normal-MJZ0liF5.woff",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-arabic-600-normal-0pRdybE_.woff2",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-arabic-400-normal-EA1o-u_Q.woff",
    "revision": null
  }, {
    "url": "assets/ibm-plex-sans-arabic-arabic-400-normal-CyU-ddYS.woff2",
    "revision": null
  }, {
    "url": "assets/html2canvas-5KAW_v1Z.js",
    "revision": null
  }, {
    "url": "assets/esm-NbHMbZ0V.js",
    "revision": null
  }, {
    "url": "assets/esm-DgKJKAK0.js",
    "revision": null
  }, {
    "url": "assets/esm-CuCfBdcf.js",
    "revision": null
  }, {
    "url": "assets/dist-D7Wszfmy.js",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-800-normal-RObK5hVW.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-800-normal-ChnkP8hn.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-700-normal-htXca11Z.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-700-normal-Cscux539.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-600-normal-DuRnqffh.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-600-normal-DAfLYaOC.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-500-normal-DxXN6Mb5.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-500-normal-De4OTi8O.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-400-normal-xCL67Y2R.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-ext-400-normal-C_BIE9Qe.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-800-normal-ReWrxM5E.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-800-normal-BBdTpBXf.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-700-normal-C3GYtKbV.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-700-normal-6fcUy4Rc.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-600-normal-mGS0uvCM.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-600-normal-buYOP1M3.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-500-normal-DkdkMETP.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-500-normal-D-WQsSKQ.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-latin-400-normal-b1R3q6Pf.woff",
    "revision": null
  }, {
    "url": "assets/cairo-latin-400-normal-Dh7otpdh.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-800-normal-G1qvPr6G.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-800-normal-CVTPwINa.woff",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-700-normal-D3nDedWX.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-700-normal-CyOqhaeK.woff",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-600-normal-rkrvveqO.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-600-normal-B3EOalmC.woff",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-500-normal-DDl0i4Xv.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-500-normal-BADfnM6v.woff",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-400-normal-DN15VWMM.woff2",
    "revision": null
  }, {
    "url": "assets/cairo-arabic-400-normal-CAYwymWN.woff",
    "revision": null
  }, {
    "url": "icon.svg",
    "revision": "8518bfa2a8dd694fe335ef0a61e04d6e"
  }, {
    "url": "pwa-192x192.png",
    "revision": "f089febd24966c2a3c3f0ed8868c4cad"
  }, {
    "url": "pwa-512x512.png",
    "revision": "bf469d3e9a21cc23b0dad17295e1517d"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "c64b255d6d6bfd2aae5b64d2d5b886d0"
  }, {
    "url": "manifest.webmanifest",
    "revision": "417346b08bfc99c66bb12a69de7feba1"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/docs\//]
  }));

}));
