const toggleEnabled = document.getElementById("toggleEnabled");
const toggleIntros = document.getElementById("toggleIntros");
const statusText = document.getElementById("statusText");

chrome.storage.local.get(["enabled", "skipIntros"], (result) => {
  toggleEnabled.checked = result.enabled !== false;
  toggleIntros.checked = result.skipIntros === true;
  updateStatus(toggleEnabled.checked);
});

toggleEnabled.addEventListener("change", () => {
  const isEnabled = toggleEnabled.checked;
  chrome.storage.local.set({ enabled: isEnabled });
  updateStatus(isEnabled);
});

toggleIntros.addEventListener("change", () => {
  chrome.storage.local.set({ skipIntros: toggleIntros.checked });
});

function updateStatus(isEnabled) {
  statusText.textContent = isEnabled ? "Active on Prime Video" : "Paused";
}