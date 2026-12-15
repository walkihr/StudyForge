import { t } from "../i18n.js";
import { renderRichText, typesetMath, escapeHtml } from "../render.js";
import { formatNextInterval, getCardMaturity } from "../srs.js";
import { RARITY_META } from "../store.js";

export function renderFlashcardsView(container, courseObj, store) {
  const lang = store.progress.lang;
  const cid = courseObj.course.id;
  let allCards = courseObj.flashcards || [];

  let topicFilter = "all";
  let modeFilter = "due"; // "due" | "all"
  let minRarity = "all";
  let flipped = false;
  let showHint = false;
  let editingCard = false;
  let showIgnored = false;
  let sessionQueue = [];
  let keyHandler = null;

  const getCardStates = () => store.progress.flashcards?.[cid] || {};

  function rebuildQueue() {
    const now = Date.now();
    const cardStates = getCardStates();
    sessionQueue = allCards.filter((c) => {
      if (!!c.ignored !== showIgnored) return false;
      if (topicFilter !== "all" && c.topicId !== topicFilter) return false;
      if (!showIgnored && !store.meetsRarity(cid, c, minRarity)) return false;
      if (!showIgnored && modeFilter === "due") {
        const st = cardStates[c.id];
        return !st || (st.due || 0) <= now;
      }
      return true;
    });
  }

  rebuildQueue();

  function cleanupKeys() {
    if (keyHandler) {
      window.removeEventListener("keydown", keyHandler);
      keyHandler = null;
    }
  }

  function rateCurrent(rating) {
    const card = sessionQueue[0];
    if (!card) return;
    store.recordFlashcardReview(cid, card.id, rating);
    flipped = false;
    showHint = false;

    sessionQueue.shift();
    if (rating === 1) {
      sessionQueue.push(card);
    }
    draw();
  }

  function draw() {
    cleanupKeys();
    if (!container.isConnected) return;

    const cardStates = getCardStates();
    const counts = { new: 0, learning: 0, mature: 0 };
    for (const c of allCards) {
      counts[getCardMaturity(cardStates[c.id])] += 1;
    }
    const lootMarkedCount = allCards.filter((c) => store.getItemRarity(cid, c) !== "common").length;
    const ignoredCount = allCards.filter((c) => c.ignored).length;

    const topicOptions = (courseObj.topics || [])
      .map((tp) => `<option value="${escapeHtml(tp.id)}" ${topicFilter === tp.id ? "selected" : ""}>${escapeHtml(tp.title)}</option>`)
      .join("");

    const card = sessionQueue[0];
    const cardState = card ? cardStates[card.id] : null;
    const rarity = card ? store.getItemRarity(cid, card) : "common";
    const cardRarityCls = rarity !== "common" ? `card-rarity-${rarity}` : "";

    const rarityBarHtml = card
      ? ["uncommon", "rare", "epic", "legendary"].map((r) => {
          const m = RARITY_META[r];
          return `<button class="rarity-btn r-${r} ${rarity === r ? "active" : ""}" data-fc-rarity="${r}" title="Importance: ${m.label}">${m.icon} ${m.label}</button>`;
        }).join("")
      : "";

    const stageHtml = editingCard && card
      ? renderFlashcardEditor(card)
      : !card
      ? `<div class="card mt-3" style="text-align:center; padding:36px;">
           <div style="font-size:2.2rem;">🎉</div>
           <h3>${showIgnored ? "No ignored flashcards" : t(lang, "sessionComplete")}</h3>
           <p class="muted">${showIgnored ? "Ignored cards for this chapter will appear here." : t(lang, "noCardsDue")}</p>
           ${showIgnored
             ? `<button class="btn btn-secondary mt-1" id="empty-ignored-btn">Back to stack</button>`
             : modeFilter === "due" && allCards.length > 0
             ? `<button class="btn btn-primary mt-1" id="switch-all-cards">${t(lang, "allCards")}</button>`
             : `<button class="btn btn-secondary mt-1" id="restart-deck-btn">Restart Deck</button>`}
         </div>`
      : `
        <div class="flashcard-stage">
          <div class="row-between muted" style="font-size:0.84rem; margin-bottom:8px;">
            <span>Queue: <strong>${sessionQueue.length}</strong> ${(card.tags || []).map((tg) => `#${escapeHtml(tg)}`).join(" ")}</span>
            <div class="row-gap">
              <div class="rarity-bar">${rarityBarHtml}</div>
              <button class="btn btn-secondary btn-sm" id="fc-edit-btn" type="button">✏️ Edit card</button>
              <button class="btn btn-secondary btn-sm" id="fc-ignore-btn" type="button">${showIgnored ? "↩ Restore card" : "🚫 Ignore card"}</button>
            </div>
          </div>
          <div class="card flashcard-box ${cardRarityCls}" id="fc-card-face">
            <div style="width:100%;" class="lesson-body">
              <div>${renderRichText(card.front)}</div>
              ${!flipped && showHint && card.hint ? `<p class="muted mt-2">💡 ${escapeHtml(card.hint)}</p>` : ""}
              ${flipped ? `<hr class="divider" /><div>${renderRichText(card.back)}</div>` : ""}
            </div>
          </div>

          <div class="row-between mt-2">
            ${!flipped && card.hint
              ? `<button class="btn btn-ghost btn-sm" id="fc-hint-btn">${t(lang, "showHint")}</button>`
              : `<span class="muted" style="font-size:0.78rem;">Shortcuts: Space = Flip · 1–4 = Rate</span>`}
            ${!flipped
              ? `<button class="btn btn-primary" id="fc-flip-btn">${t(lang, "showAnswer")}</button>`
              : ""}
          </div>

          ${flipped ? `
            <div class="rate-grid">
              <button class="rate-btn r1" data-rate="1">1 · ${t(lang, "rateAgain")}<small>Re-queue · 10m</small></button>
              <button class="rate-btn r2" data-rate="2">2 · ${t(lang, "rateHard")}<small>${formatNextInterval(cardState, 2)}</small></button>
              <button class="rate-btn r3" data-rate="3">3 · ${t(lang, "rateGood")}<small>${formatNextInterval(cardState, 3)}</small></button>
              <button class="rate-btn r4" data-rate="4">4 · ${t(lang, "rateEasy")}<small>${formatNextInterval(cardState, 4)}</small></button>
            </div>` : ""}
        </div>
      `;

    container.innerHTML = `
      <div class="card">
        <div class="row-between">
          <div>
            <h3 style="margin:0;">${t(lang, "cardsTitle")}</h3>
            <div class="anki-counts">
              <span class="anki-new">${t(lang, "cardsNew")}: ${counts.new}</span>
              <span class="anki-learn">${t(lang, "cardsLearning")}: ${counts.learning}</span>
              <span class="anki-mature">${t(lang, "cardsMature")}: ${counts.mature}</span>
              <span class="badge">Loot marked: ${lootMarkedCount} / ${allCards.length}</span>
            </div>
          </div>
          <div class="row-gap">
            <select id="fc-topic-select" style="width:auto;">
              <option value="all">${t(lang, "allTopics")}</option>
              ${topicOptions}
            </select>
            <button class="btn btn-sm ${modeFilter === "due" ? "btn-primary" : "btn-secondary"}" id="fc-mode-due">${t(lang, "dueOnly")}</button>
            <button class="btn btn-sm ${modeFilter === "all" ? "btn-primary" : "btn-secondary"}" id="fc-mode-all">${t(lang, "allCards")}</button>
            <button class="btn btn-secondary btn-sm" id="fc-shuffle-btn" type="button" ${sessionQueue.length < 2 ? "disabled" : ""}>🔀 Shuffle stack</button>
            <button class="btn btn-secondary btn-sm" id="fc-toggle-ignored" type="button" ${ignoredCount === 0 && !showIgnored ? "disabled" : ""}>${showIgnored ? "← Back to stack" : `Ignored (${ignoredCount})`}</button>
          </div>
        </div>
        <div class="rarity-bar mt-2">
          <button class="rarity-btn r-common ${minRarity === "all" ? "active" : ""}" data-fc-filter="all">All</button>
          <button class="rarity-btn r-uncommon ${minRarity === "uncommon" ? "active" : ""}" data-fc-filter="uncommon">🟢 Uncommon+</button>
          <button class="rarity-btn r-rare ${minRarity === "rare" ? "active" : ""}" data-fc-filter="rare">🔵 Rare+</button>
          <button class="rarity-btn r-epic ${minRarity === "epic" ? "active" : ""}" data-fc-filter="epic">🟣 Epic+</button>
          <button class="rarity-btn r-legendary ${minRarity === "legendary" ? "active" : ""}" data-fc-filter="legendary">🟠 Legendary</button>
        </div>
      </div>
      ${stageHtml}
    `;
    typesetMath(container);

    container.querySelector("#fc-topic-select").addEventListener("change", (e) => {
      topicFilter = e.target.value;
      flipped = false; showHint = false;
      rebuildQueue();
      draw();
    });
    container.querySelectorAll("[data-fc-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        minRarity = btn.dataset.fcFilter;
        flipped = false; showHint = false;
        rebuildQueue();
        draw();
      });
    });
    container.querySelector("#fc-mode-due").addEventListener("click", () => {
      modeFilter = "due"; flipped = false; showHint = false;
      rebuildQueue();
      draw();
    });
    container.querySelector("#fc-mode-all").addEventListener("click", () => {
      modeFilter = "all"; flipped = false; showHint = false;
      rebuildQueue();
      draw();
    });
    container.querySelector("#fc-shuffle-btn").addEventListener("click", () => {
      for (let i = sessionQueue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [sessionQueue[i], sessionQueue[j]] = [sessionQueue[j], sessionQueue[i]];
      }
      flipped = false;
      showHint = false;
      draw();
    });
    container.querySelector("#fc-toggle-ignored").addEventListener("click", () => {
      showIgnored = !showIgnored;
      editingCard = false;
      flipped = false;
      showHint = false;
      rebuildQueue();
      draw();
    });
    container.querySelector("#switch-all-cards")?.addEventListener("click", () => {
      modeFilter = "all"; flipped = false; showHint = false;
      rebuildQueue();
      draw();
    });
    container.querySelector("#restart-deck-btn")?.addEventListener("click", () => {
      flipped = false; showHint = false;
      rebuildQueue();
      draw();
    });
    container.querySelector("#empty-ignored-btn")?.addEventListener("click", () => {
      showIgnored = false;
      rebuildQueue();
      draw();
    });
    container.querySelectorAll("[data-fc-rarity]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (card) {
          store.setItemRarity(cid, card, btn.dataset.fcRarity);
          if (!showIgnored && minRarity !== "all" && !store.meetsRarity(cid, card, minRarity)) {
            sessionQueue.shift();
            flipped = false; showHint = false;
          }
          draw();
        }
      });
    });
    container.querySelector("#fc-ignore-btn")?.addEventListener("click", () => {
      if (card && store.setFlashcardIgnored(cid, card.id, !showIgnored)) {
        Object.assign(courseObj, store.courses[cid]);
        allCards = courseObj.flashcards || [];
        sessionQueue.shift();
        flipped = false;
        showHint = false;
        draw();
      }
    });
    container.querySelector("#fc-edit-btn")?.addEventListener("click", () => {
      editingCard = true;
      draw();
    });
    container.querySelector("#cancel-fc-edit-btn")?.addEventListener("click", () => {
      editingCard = false;
      draw();
    });
    container.querySelector("#save-fc-edit-btn")?.addEventListener("click", () => {
      const getValue = (name) => container.querySelector(`[name="${name}"]`)?.value ?? "";
      const front = getValue("front").trim();
      const back = getValue("back").trim();
      const errorBox = container.querySelector("#fc-edit-error");
      const showError = (message) => {
        errorBox.textContent = message;
        errorBox.classList.remove("hidden");
      };
      if (!front || !back) {
        showError("A flashcard needs both a front and a back.");
        return;
      }

      const tags = getValue("tags").split(",").map((tag) => tag.trim()).filter(Boolean);
      const updatedCard = {
        ...card,
        front,
        back,
        hint: getValue("hint").trim(),
        tags
      };
      if (!store.updateFlashcard(cid, card.id, updatedCard)) {
        showError("This flashcard could not be found. Close the session and try again.");
        return;
      }

      Object.assign(courseObj, store.courses[cid]);
      allCards = courseObj.flashcards || [];
      sessionQueue[0] = allCards.find((item) => item.id === card.id);
      editingCard = false;
      draw();
    });
    container.querySelector("#fc-hint-btn")?.addEventListener("click", () => {
      showHint = true; draw();
    });
    const flip = () => { flipped = true; draw(); };
    container.querySelector("#fc-flip-btn")?.addEventListener("click", flip);
    container.querySelector("#fc-card-face")?.addEventListener("click", () => {
      if (!flipped) flip();
    });
    container.querySelectorAll("[data-rate]").forEach((btn) => {
      btn.addEventListener("click", () => rateCurrent(Number(btn.dataset.rate)));
    });

    if (card) {
      keyHandler = (e) => {
        if (!container.isConnected) return cleanupKeys();
        if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
        if (e.code === "Space" && !flipped) {
          e.preventDefault();
          flip();
        } else if (flipped && ["1", "2", "3", "4"].includes(e.key)) {
          rateCurrent(Number(e.key));
        }
      };
      window.addEventListener("keydown", keyHandler);
    }
  }

  draw();
}

function renderFlashcardEditor(card) {
  const field = (name, label, value, rows) => `
    <label class="field">
      <span>${label}</span>
      <textarea name="${name}" rows="${rows}">${escapeHtml(value || "")}</textarea>
    </label>`;
  return `
    <div class="card mt-3">
      <h3>Edit flashcard</h3>
      <p class="muted">Markdown and math notation are supported. Separate tags with commas.</p>
      ${field("front", "Front / question", card.front, 5)}
      ${field("back", "Back / answer", card.back, 6)}
      ${field("hint", "Hint (optional)", card.hint, 3)}
      <label class="field">
        <span>Tags (optional)</span>
        <input name="tags" type="text" value="${escapeHtml((card.tags || []).join(", "))}" />
      </label>
      <div id="fc-edit-error" class="error-box hidden" role="alert"></div>
      <div class="row-gap mt-2">
        <button class="btn btn-secondary" id="cancel-fc-edit-btn" type="button">Cancel</button>
        <button class="btn btn-primary" id="save-fc-edit-btn" type="button">Save changes</button>
      </div>
    </div>
  `;
}
