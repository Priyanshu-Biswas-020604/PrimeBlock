(() => {
  let isEnabled = true;

  // Sync live toggle state from content.js
  window.addEventListener("message", (event) => {
    if (event.source === window && event.data?.type === "PRIME_ADBLOCK_STATE") {
      isEnabled = Boolean(event.data.enabled);
    }
  });

  const AD_KEYS = new Set([
    "cuepointPlaylist",
    "adBreaks",
    "vodAdBreaks",
    "adBreakList",
    "prerollAdBreak",
    "midrollAdBreaks",
    "postrollAdBreaks",
    "adPlaybackInfo"
  ]);

  function stripAdKeysFromObject(obj) {
    if (!obj || typeof obj !== "object") return obj;

    if (Array.isArray(obj)) {
      return obj.map(stripAdKeysFromObject);
    }

    for (const key of Object.keys(obj)) {
      if (AD_KEYS.has(key)) {
        delete obj[key];
      } else if (typeof obj[key] === "object" && obj[key] !== null) {
        stripAdKeysFromObject(obj[key]);
      }
    }
    return obj;
  }

  function sanitizeHLS(manifestText) {
    const lines = manifestText.split("\n");
    const cleaned = [];
    let skippingAdCue = false;

    for (const line of lines) {
      if (line.startsWith("#EXT-X-CUE-OUT")) {
        skippingAdCue = true;
        continue;
      }
      if (line.startsWith("#EXT-X-CUE-IN")) {
        skippingAdCue = false;
        continue;
      }
      if (
        line.startsWith("#EXT-X-DATERANGE") &&
        (/SCTE35/i.test(line) || /ad|preroll|midroll/i.test(line))
      ) {
        continue;
      }
      if (!skippingAdCue) {
        cleaned.push(line);
      }
    }
    return cleaned.join("\n");
  }

  function sanitizeDASH(mpdText) {
    try {
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(mpdText, "application/xml");
      if (xmlDoc.querySelector("parsererror")) return mpdText;

      const periods = Array.from(xmlDoc.querySelectorAll("Period"));
      if (periods.length <= 1) return mpdText;

      let removed = false;
      for (const period of periods) {
        const id = (period.getAttribute("id") || "").toLowerCase();
        if (/(ad|preroll|midroll|postroll|splice|bumper)/.test(id)) {
          period.remove();
          removed = true;
        }
      }

      if (!removed || xmlDoc.querySelectorAll("Period").length === 0) {
        return mpdText;
      }

      return new XMLSerializer().serializeToString(xmlDoc);
    } catch {
      return mpdText;
    }
  }

  function sanitizePayload(url, rawText) {
    if (!isEnabled || !rawText) return rawText;

    // 1. Playback resource JSON (cuepoint schedules)
    if (/GetPlaybackResources|playback|vod/i.test(url)) {
      try {
        const parsed = JSON.parse(rawText);
        const cleaned = stripAdKeysFromObject(parsed);
        return JSON.stringify(cleaned);
      } catch {
        // Not JSON; fall through to manifest checks
      }
    }

    // 2. HLS playlist
    if (/\.m3u8/i.test(url) || rawText.includes("#EXTM3U")) {
      return sanitizeHLS(rawText);
    }

    // 3. MPEG-DASH manifest
    if (/\.mpd/i.test(url) || rawText.includes("<MPD")) {
      return sanitizeDASH(rawText);
    }

    return rawText;
  }

  function isTargetUrl(url) {
    return /GetPlaybackResources|playback|\.m3u8|\.mpd|vmap|vast/i.test(url);
  }

  // Wrap window.fetch
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const requestUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
    const response = await originalFetch.apply(this, args);

    if (!isEnabled || !isTargetUrl(requestUrl)) {
      return response;
    }

    try {
      const cloned = response.clone();
      const rawText = await cloned.text();
      const modifiedText = sanitizePayload(requestUrl, rawText);

      if (modifiedText === rawText) return response;

      return new Response(modifiedText, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
      });
    } catch {
      return response;
    }
  };

  // Wrap XMLHttpRequest
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._primeInterceptorUrl = typeof url === "string" ? url : "";
    return originalOpen.apply(this, [method, url, ...rest]);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    if (isEnabled && isTargetUrl(this._primeInterceptorUrl)) {
      this.addEventListener("readystatechange", function () {
        if (this.readyState === 4 && this.status === 200 && typeof this.responseText === "string") {
          const modified = sanitizePayload(this._primeInterceptorUrl, this.responseText);
          if (modified !== this.responseText) {
            Object.defineProperty(this, "responseText", { value: modified });
            Object.defineProperty(this, "response", { value: modified });
          }
        }
      });
    }
    return originalSend.apply(this, args);
  };
})();