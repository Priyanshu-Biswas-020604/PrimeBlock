(() => {
  let settings = {
    enabled: true,
    skipIntros: false
  };

  let isHandlingAd = false;
  let savedPlaybackRate = 1.0;
  let savedMutedState = false;
  let lastSeekTimestamp = 0;

  function broadcastState() {
    window.postMessage(
      { type: "PRIME_ADBLOCK_STATE", enabled: settings.enabled },
      "*"
    );
  }

  chrome.storage.local.get(["enabled", "skipIntros"], (result) => {
    if (typeof result.enabled === "boolean") settings.enabled = result.enabled;
    if (typeof result.skipIntros === "boolean") settings.skipIntros = result.skipIntros;
    broadcastState();
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled) {
      settings.enabled = changes.enabled.newValue;
      broadcastState();
    }
    if (changes.skipIntros) {
      settings.skipIntros = changes.skipIntros.newValue;
    }
  });

  function getActiveVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    return videos.find((v) => v.readyState >= 2 && !v.paused && v.duration > 0) || videos[0] || null;
  }

  function getAdRemainingSeconds() {
    const playerContainer = document.querySelector("#dv-web-player, .webPlayerSDKContainer");
    if (!playerContainer) return null;

    const adSelectors = [
      ".atvwebplayersdk-ad-timer-text",
      "[class*='ad-timer']",
      "[class*='adTimer']",
      "[class*='ad-badge']",
      "[data-testid='ad-timer']"
    ];

    for (const selector of adSelectors) {
      const el = playerContainer.querySelector(selector);
      if (el && el.offsetParent !== null) {
        const text = el.textContent.trim();
        if (text.length > 0) {
          const match = text.match(/(\d+):(\d+)/);
          if (match) {
            return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
          }
          return 0;
        }
      }
    }

    const overlayTexts = playerContainer.querySelectorAll("span, div");
    for (const node of overlayTexts) {
      if (node.children.length === 0 && node.offsetParent !== null) {
        const text = node.textContent.trim();
        const match = text.match(/^Ad(?:\s+(\d+):(\d+))?$/i);
        if (match) {
          if (match[1] && match[2]) {
            return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
          }
          return 0;
        }
      }
    }

    return null;
  }

  function handleSkipButtons() {
    const skipButton = document.querySelector(
      ".atvwebplayersdk-skipelement-button, [class*='skipelement-button']"
    );

    if (!skipButton || skipButton.offsetParent === null) return;

    const buttonText = skipButton.textContent.trim().toLowerCase();

    if (buttonText === "skip" || buttonText.includes("skip ad")) {
      skipButton.click();
      return;
    }

    if (settings.skipIntros && (buttonText.includes("intro") || buttonText.includes("recap"))) {
      skipButton.click();
    }
  }

  function processPlayerState() {
    if (!settings.enabled) {
      if (isHandlingAd) restoreVideoState();
      return;
    }

    handleSkipButtons();

    const video = getActiveVideo();
    if (!video) return;

    const remainingAdSeconds = getAdRemainingSeconds();

    if (remainingAdSeconds !== null) {
      if (!isHandlingAd) {
        isHandlingAd = true;
        savedPlaybackRate = video.playbackRate || 1.0;
        savedMutedState = video.muted;
      }

      // Immediately hide video frame and mute so no ad flashes on screen
      video.style.opacity = "0";
      if (!video.muted) video.muted = true;

      // Attempt an instant timeline seek past the ad break (throttled once per 1.5s)
      const now = Date.now();
      if (remainingAdSeconds > 0 && now - lastSeekTimestamp > 1500 && Number.isFinite(video.duration)) {
        lastSeekTimestamp = now;
        const targetTime = Math.min(video.currentTime + remainingAdSeconds + 0.5, video.duration - 0.5);
        if (targetTime > video.currentTime) {
          video.currentTime = targetTime;
        }
      }

      // Keep 16x speed active under the black mask in case Widevine blocks direct seeking
      if (video.playbackRate !== 16.0) {
        try {
          video.playbackRate = 16.0;
        } catch {
          video.playbackRate = 8.0;
        }
      }
    } else if (isHandlingAd) {
      restoreVideoState();
    }
  }

  function restoreVideoState() {
    const video = getActiveVideo();
    if (video) {
      video.style.opacity = "";
      video.playbackRate = savedPlaybackRate;
      video.muted = savedMutedState;
    }
    isHandlingAd = false;
  }

  function startObserver() {
    if (!document.body) {
      requestAnimationFrame(startObserver);
      return;
    }

    const observer = new MutationObserver(() => {
      processPlayerState();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    setInterval(processPlayerState, 150);
  }

  startObserver();
})();