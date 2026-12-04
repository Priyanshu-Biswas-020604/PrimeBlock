(() => {
  let settings = {
    enabled: true,
    skipIntros: false
  };

  let isHandlingAd = false;
  let savedPlaybackRate = 1.0;
  let savedMutedState = false;

  // Load saved user preferences
  chrome.storage.local.get(["enabled", "skipIntros"], (result) => {
    if (typeof result.enabled === "boolean") settings.enabled = result.enabled;
    if (typeof result.skipIntros === "boolean") settings.skipIntros = result.skipIntros;
  });

  // Listen for live toggle updates from the popup
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled) settings.enabled = changes.enabled.newValue;
    if (changes.skipIntros) settings.skipIntros = changes.skipIntros.newValue;
  });

  function getActiveVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    // Find the video element currently playing or with loaded media data
    return videos.find((v) => v.readyState >= 2 && !v.paused && v.duration > 0) || videos[0] || null;
  }

  function isAdPlaying() {
    const playerContainer = document.querySelector("#dv-web-player, .webPlayerSDKContainer");
    if (!playerContainer) return false;

    // 1. Check Amazon's SDK ad timer / ad badge classes
    const adSelectors = [
      ".atvwebplayersdk-ad-timer-text",
      "[class*='ad-timer']",
      "[class*='adTimer']",
      "[class*='ad-badge']",
      "[data-testid='ad-timer']"
    ];

    for (const selector of adSelectors) {
      const el = playerContainer.querySelector(selector);
      if (el && el.offsetParent !== null && el.textContent.trim().length > 0) {
        return true;
      }
    }

    // 2. Fallback: Check for visible "Ad" label or countdown inside the player overlay
    const overlayTexts = playerContainer.querySelectorAll("span, div");
    for (const node of overlayTexts) {
      if (node.children.length === 0 && node.offsetParent !== null) {
        const text = node.textContent.trim();
        // Matches Prime's "Ad 0:30" or standalone "Ad" badge
        if (/^Ad(\s+\d+:\d+)?$/i.test(text)) {
          return true;
        }
      }
    }

    return false;
  }

  function handleSkipButtons() {
    const skipButton = document.querySelector(
      ".atvwebplayersdk-skipelement-button, [class*='skipelement-button']"
    );

    if (!skipButton || skipButton.offsetParent === null) return;

    const buttonText = skipButton.textContent.trim().toLowerCase();

    // Always skip pre-roll trailers/promos ("Skip")
    if (buttonText === "skip" || buttonText.includes("skip ad")) {
      skipButton.click();
      return;
    }

    // Optionally skip intros/recaps if user enabled it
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

    const adActive = isAdPlaying();

    if (adActive) {
      if (!isHandlingAd) {
        // Save user's normal playback state before accelerating
        isHandlingAd = true;
        savedPlaybackRate = video.playbackRate || 1.0;
        savedMutedState = video.muted;
      }

      // Mute and run at Chrome's maximum supported playback speed (16x)
      if (!video.muted) video.muted = true;
      if (video.playbackRate !== 16.0) {
        try {
          video.playbackRate = 16.0;
        } catch (e) {
          // Fallback if Prime restricts 16x on a specific stream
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
      video.playbackRate = savedPlaybackRate;
      video.muted = savedMutedState;
    }
    isHandlingAd = false;
  }

  // Observe DOM mutations for instant reaction when ad overlays appear
  const observer = new MutationObserver(() => {
    processPlayerState();
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // High-frequency fallback loop to enforce playbackRate if Prime's player tries to reset it
  setInterval(processPlayerState, 250);
})();