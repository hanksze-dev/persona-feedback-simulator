// Client-side: form handling, API calls, debate/synthesis rendering

const DEFAULT_BTN_LABEL = "Run Simulation";
const HISTORY_STORAGE_KEY = "simulation-history";

function storageAvailable() {
  try {
    if (typeof window === "undefined" || !("localStorage" in window)) {
      return false;
    }
    const testKey = "__storage_test__";
    window.localStorage.setItem(testKey, testKey);
    window.localStorage.removeItem(testKey);
    return true;
  } catch (err) {
    console.warn("[storage] localStorage is not available:", err);
    return false;
  }
}

function getHistory() {
  if (!storageAvailable()) return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("[history] Failed to read or parse history:", err);
    return [];
  }
}

function saveToHistory(simulation) {
  if (!storageAvailable()) return;
  try {
    const history = getHistory();
    history.unshift(simulation);
    const trimmed = history.slice(0, 20);
    window.localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify(trimmed)
    );
  } catch (err) {
    console.error("[history] Failed to save simulation:", err, { simulation });
  }
}

function clearHistory() {
  if (!storageAvailable()) return;
  try {
    window.localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch (err) {
    console.error("[history] Failed to clear history:", err);
  }
}

if (typeof window !== "undefined") {
  window.clearHistory = clearHistory;
}

document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("simulation-form");
  const productIdeaTextarea = document.getElementById("product-idea");
  const personaCards = document.querySelectorAll(
    "#personas-container .persona-card"
  );
  const personaInputSets = Array.from(personaCards).map((card) =>
    card.querySelectorAll('input[type="text"]')
  );
  const submitBtn = document.getElementById("run-simulation");
  const statusMessage = document.getElementById("status-message");
  const formValidationError = document.getElementById(
    "form-validation-error"
  );
  const outputSection = document.getElementById("output-section");
  const debateContainer = document.getElementById("debate-container");
  const synthesisContainer = document.getElementById("synthesis-container");
  const debateHeading = document.querySelector(
    "#output-section .output-heading"
  );
  const historyList = document.getElementById("history-list");
  const historyEmpty = document.getElementById("history-empty");
  const clearHistoryButton = document.getElementById("clear-history-button");

  const hasStorage = storageAvailable();
  if (!hasStorage) {
    console.warn(
      "[storage] localStorage is not available; simulation history will not be persisted."
    );
  } else {
    renderHistory();
  }

  if (
    !form ||
    !productIdeaTextarea ||
    !submitBtn ||
    !statusMessage ||
    !outputSection ||
    !debateContainer ||
    !synthesisContainer
  ) {
    console.error("[app] Missing required DOM nodes");
    return;
  }

  form.addEventListener("submit", handleSubmit);
  if (clearHistoryButton) {
    clearHistoryButton.addEventListener("click", () => {
      if (!hasStorage) return;
      const confirmed = window.confirm(
        "Clear all saved simulations from this browser?"
      );
      if (!confirmed) return;
      clearHistory();
      renderHistory();
    });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    clearInlineValidation();

    const productIdea = productIdeaTextarea.value.trim();
    const personasPayload = buildPersonasPayload();
    const namedCount = countNamedPersonas();

    if (!productIdea) {
      productIdeaTextarea.parentElement?.classList.add("field-error");
      showInlineValidation(
        "Please describe your product idea before running the simulation."
      );
      return;
    }

    if (namedCount < 3) {
      personaInputSets.forEach((inputs) => {
        const nameInput = inputs[0];
        if (nameInput && !nameInput.value.trim()) {
          nameInput.closest(".field")?.classList.add("field-error");
        }
      });
      showInlineValidation(
        "Enter a name for at least three personas so the debate has enough distinct perspectives."
      );
      return;
    }

    try {
      submitBtn.disabled = true;
      form.classList.add("form-disabled");
      statusMessage.className = "status-message loading";
      statusMessage.innerHTML =
        '<div class="status-message-inner"><div class="spinner"></div><div class="status-message-text">AI personas are discussing your idea... This usually takes 10–20 seconds.</div></div>';
      outputSection.classList.add("hidden");
      outputSection.classList.remove("output-visible");
      outputSection.setAttribute("aria-hidden", "true");
      debateContainer.innerHTML = "";
      synthesisContainer.innerHTML = "";

      const slowTimer = window.setTimeout(() => {
        statusMessage.innerHTML =
          '<div class="status-message-inner"><div class="spinner"></div><div class="status-message-text">Still thinking...</div></div>';
      }, 5000);
      const almostTimer = window.setTimeout(() => {
        statusMessage.innerHTML =
          '<div class="status-message-inner"><div class="spinner"></div><div class="status-message-text">Almost done...</div></div>';
      }, 15000);

      const res = await fetch("/api/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIdea,
          personas: personasPayload,
        }),
      });

      window.clearTimeout(slowTimer);
      window.clearTimeout(almostTimer);

      let data = {};
      try {
        data = await res.json();
      } catch {
        data = {};
      }

      if (!res.ok) {
        const statusCode = res.status;
        let friendly;
        if (statusCode === 401) {
          friendly = "API key issue. Please check your setup.";
        } else if (statusCode === 429) {
          friendly = "Too many requests. Please wait a minute and try again.";
        } else if (statusCode >= 500) {
          friendly =
            "Something went wrong on the server. Please try again in a bit.";
        }
        const rawMsg =
          data.error ||
          data.details ||
          `Request failed (${statusCode})`;
        const message = friendly || rawMsg;
        throw new Error(message);
      }

      if (!Array.isArray(data.debate) || typeof data.synthesis !== "string") {
        throw new Error("Unexpected response from the server.");
      }

      displayDebate(data.debate);
      displaySynthesis(data.synthesis);
      outputSection.classList.remove("hidden");
      outputSection.setAttribute("aria-hidden", "false");
      outputSection.classList.add("output-visible");
      statusMessage.textContent = "";
      statusMessage.className = "status-message success";

      if (hasStorage) {
        const simulationEntry = {
          id: Date.now(),
          timestamp: new Date().toLocaleString(),
          productIdea:
            productIdea.length > 100
              ? `${productIdea.slice(0, 100)}...`
              : productIdea,
          personas: personasPayload.map((p) => p.name),
          debate: data.debate,
          synthesis: data.synthesis,
        };
        saveToHistory(simulationEntry);
        renderHistory(simulationEntry.id);
      }
    } catch (err) {
      let message =
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again.";
      console.error("[simulate] request failed", err, {
        productIdeaLength: productIdea.length,
        personaCount: personasPayload.length,
      });
      if (err instanceof TypeError) {
        message =
          "Cannot connect to server. Check your internet connection or if the backend is running.";
      }
      statusMessage.className = "status-message error";
      statusMessage.innerHTML = `<div class="status-message-inner"><div class="status-message-text">${message}</div><button type="button" id="retry-button" class="history-clear-button" style="margin-top:0.25rem;">Try Again</button></div>`;
      const retry = document.getElementById("retry-button");
      if (retry) {
        retry.addEventListener("click", () => {
          statusMessage.textContent = "";
          statusMessage.className = "status-message";
        });
      }
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = DEFAULT_BTN_LABEL;
      form.classList.remove("form-disabled");
    }
  }

  function clearInlineValidation() {
    if (formValidationError) {
      formValidationError.textContent = "";
      formValidationError.classList.remove("is-visible");
    }
    productIdeaTextarea.parentElement?.classList.remove("field-error");
    personaInputSets.forEach((inputs) => {
      const nameInput = inputs[0];
      nameInput?.closest(".field")?.classList.remove("field-error");
    });
  }

  function showInlineValidation(message) {
    statusMessage.textContent = "";
    statusMessage.className = "status-message";
    if (formValidationError) {
      formValidationError.textContent = message;
      formValidationError.classList.add("is-visible");
    } else {
      statusMessage.textContent = message;
      statusMessage.className = "status-message error";
    }
  }

  function countNamedPersonas() {
    let n = 0;
    personaInputSets.forEach((inputs) => {
      const nameInput = inputs[0];
      if (nameInput && nameInput.value.trim() !== "") n += 1;
    });
    return n;
  }

  function buildPersonasPayload() {
    const personas = [];
    personaInputSets.forEach((inputs, index) => {
      const name = (inputs[0]?.value ?? "").trim();
      const role = (inputs[1]?.value ?? "").trim();
      const concern = (inputs[2]?.value ?? "").trim();
      const i = index + 1;
      personas.push({
        name: name || `Persona ${i}`,
        role: role || "Not specified",
        concern: concern || "Not specified",
      });
    });
    return personas;
  }

  function displayDebate(debate) {
    debateContainer.innerHTML = "";
    if (debateHeading) {
      debateHeading.textContent = "The Debate";
    }
    const paletteBySpeaker = new Map();
    const paletteSlots = [0, 1, 2, 3, 4]; // 5 distinct colors
    let nextSlotIndex = 0;

    debate.forEach((turn) => {
      if (!turn || typeof turn.speaker !== "string" || typeof turn.message !== "string") {
        return;
      }
      if (!paletteBySpeaker.has(turn.speaker)) {
        const slot = paletteSlots[nextSlotIndex % paletteSlots.length];
        paletteBySpeaker.set(turn.speaker, slot);
        nextSlotIndex += 1;
      }
      const v = paletteBySpeaker.get(turn.speaker);
      const row = document.createElement("div");
      const alignmentClass =
        debateContainer.childElementCount % 2 === 0
          ? "debate-turn--left"
          : "debate-turn--right";
      row.className = `debate-turn debate-turn--palette-${v} ${alignmentClass}`;
      const badge = document.createElement("span");
      badge.className = `debate-speaker-badge debate-speaker-badge--${v}`;
      badge.textContent = turn.speaker;
      const body = document.createElement("div");
      body.className = "debate-message-body";
      const text = document.createElement("p");
      text.className = "debate-message-text";
      text.textContent = turn.message;
      body.appendChild(text);
      row.appendChild(badge);
      row.appendChild(body);
      debateContainer.appendChild(row);
    });
  }

  function displaySynthesis(synthesis) {
    synthesisContainer.innerHTML = "";
    const heading = document.createElement("h3");
    heading.className = "synthesis-heading";
    heading.textContent = "💡 Key Tensions & Insights";
    const paragraph = document.createElement("p");
    paragraph.className = "synthesis-text";
    paragraph.textContent = synthesis;
    synthesisContainer.appendChild(heading);
    synthesisContainer.appendChild(paragraph);
  }

  function renderHistory(activeId) {
    if (!historyList || !historyEmpty) return;
    const history = hasStorage ? getHistory() : [];
    historyList.innerHTML = "";
    if (!history.length) {
      historyEmpty.style.display = "block";
      return;
    }
    historyEmpty.style.display = "none";
    history.forEach((item) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "history-item";
      if (activeId && item.id === activeId) {
        card.classList.add("history-item--active");
      }
      const title = document.createElement("div");
      title.className = "history-item-title";
      const titleText =
        item.productIdea && typeof item.productIdea === "string"
          ? item.productIdea
          : "Untitled simulation";
      title.textContent =
        titleText.length > 100
          ? `${titleText.slice(0, 100)}...`
          : titleText;

      const meta = document.createElement("div");
      meta.className = "history-item-meta";
      const timestamp = document.createElement("span");
      timestamp.textContent = item.timestamp || "";
      const personasInfo = document.createElement("span");
      const count = Array.isArray(item.personas) ? item.personas.length : 0;
      personasInfo.textContent =
        count === 1 ? "1 persona" : `${count} personas`;
      meta.appendChild(timestamp);
      meta.appendChild(personasInfo);

      card.appendChild(title);
      card.appendChild(meta);
      card.addEventListener("click", () => {
        loadSimulation(item.id);
      });
      historyList.appendChild(card);
    });
  }

  function loadSimulation(id) {
    if (!hasStorage) return;
    const history = getHistory();
    const match = history.find((entry) => entry.id === id);
    if (!match) {
      console.warn("[history] Simulation not found for id:", id);
      return;
    }
    try {
      displayDebate(match.debate || []);
      displaySynthesis(match.synthesis || "");
      outputSection.classList.remove("hidden");
      outputSection.setAttribute("aria-hidden", "false");
      outputSection.classList.add("output-visible");
      renderHistory(id);
    } catch (err) {
      console.error("[history] Failed to load simulation:", err, { id, match });
    }
  }
});
