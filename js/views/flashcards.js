import { t } from "../i18n.js";
import { renderRichText, typesetMath } from "../render.js";
import { formatNextInterval, getCardMaturity } from "../srs.js";

export function renderFlashcardsView(container, courseObj, store) {
  const lang = store.progress.lang;
  const cid = courseObj.course.id;
  const allCards = courseObj.flashcards || [];
  const cardStates = store.progress.flashcards[cid] || {};

  let topicFilter = "all";
  let modeFilter = "due"; // "due" | "all"
  let flipped = false;
  let showHint = false;
  let currentIdx = 0;

  function getDeck() {
    const now = Date.now();
    return allCards.filter((c) => {
      if (topicFilter !== "all" && c.topicId !== topicFilter) return false;
      if (modeFilter === "due") {
        const st = cardStates[c.id];
        return !st || (st.due || 0) <= now;
      }
      return true;
    });
  }

  function draw() {
    const deck = getDeck();
    if (currentIdx >= deck.length) currentIdx = 0;

    let counts = { new: 0, learning: 0, mature: 0 };
    for (const c of allCards) {
      counts[getCardMaturity(cardStates[c.id])] += 1;
    }

    const topicOptions = (courseObj.topics || [])
      .map((tp) => `<option value="${tp.id}" ${topicFilter === tp.id ? "selected" : ""}>${tp.title}</option>`)
      .join("");

    const card = deck[currentIdx];
    const cardState = card ? cardStates[card.id] : null;

    const stageHtml = !card
      ? `<div class="card mt-3" style="text-align:center; padding:36px;">
           <div style="font-size:2.2rem;">🎉</div>
           <h3>${t(lang, "sessionComplete")}</h3>
           <p class="muted">${t(lang, "noCardsDue")}</p>
           ${modeFilter === "due" && allCards.length > 0
             ? `<button class="btn btn-primary mt-1" id="switch-all-cards">${t(lang, "allCards")}</button>`
             : ""}
         </div>`
      : `
        <div class="flashcard-stage">
          <div class="row-between muted" style="font-size:0.84rem; margin-bottom:8px;">
            <span>Card ${currentIdx + 1} / ${deck.length}</span>
            <span>${(card.tags || []).map((tg) => `#${tg}`).join(" ")}</span>
          </div>
          <div class="card flashcard-box" id="fc-card-face">
            <div style="width:100%;">
              ${renderRichText(card.front)}
              ${!flipped && showHint && card.hint ? `<p class="muted mt-2">💡 ${card.hint}</p>` : ""}
              ${flipped ? `<hr class="divider" /><div>${renderRichText(card.back)}</div>` : ""}
            </div>
          </div>

          <div class="row-between mt-2">
            ${!flipped && card.hint
              ? `<button class="btn btn-ghost btn-sm" id="fc-hint-btn">${t(lang, "showHint")}</button>`
              : `<span></span>`}
            ${!flipped
              ? `<button class="btn btn-primary" id="fc-flip-btn">${t(lang, "showAnswer")}</button>`
              : ""}
          </div>

          ${flipped ? `
            <div class="rate-grid">
              <button class="rate-btn r1" data-rate="1">${t(lang, "rateAgain")}<small>${formatNextInterval(cardState, 1)}</small></button>
              <button class="rate-btn r2" data-rate="2">${t(lang, "rateHard")}<small>${formatNextInterval(cardState, 2)}</small></button>
              <button class="rate-btn r3" data-rate="3">${t(lang, "rateGood")}<small>${formatNextInterval(cardState, 3)}</small></button>
              <button class="rate-btn r4" data-rate="4">${t(lang, "rateEasy")}<small>${formatNextInterval(cardState, 4)}</small></button>
            </div>` : ""}
        </div>
      `;

    container.innerHTML = `
      <div class="card">
        <div class="row-between">
          <div>
            <h3 style="margin:0;">${t(lang, "cardsTitle")}</h3>
            <div class="row-gap mt-1">
              <span class="badge">${t(lang, "cardsNew")}: ${counts.new}</span>
              <span class="badge badge-amber">${t(lang, "cardsLearning")}: ${counts.learning}</span>
              <span class="badge badge-green">${t(lang, "cardsMature")}: ${counts.mature}</span>
            </div>
          </div>
          <div class="row-gap">
            <select id="fc-topic-select" style="width:auto;">
              <option value="all">${t(lang, "allTopics")}</option>
              ${topicOptions}
            </select>
            <button class="btn btn-sm ${modeFilter === "due" ? "btn-primary" : "btn-secondary"}" id="fc-mode-due">${t(lang, "dueOnly")}</button>
            <button class="btn btn-sm ${modeFilter === "all" ? "btn-primary" : "btn-secondary"}" id="fc-mode-all">${t(lang, "allCards")}</button>
          </div>
        </div>
      </div>
      ${stageHtml}
    `;
    typesetMath(container);

    container.querySelector("#fc-topic-select").addEventListener("change", (e) => {
      topicFilter = e.target.value;
      currentIdx = 0; flipped = false; showHint = false; draw();
    });
    container.querySelector("#fc-mode-due").addEventListener("click", () => {
      modeFilter = "due"; currentIdx = 0; flipped = false; draw();
    });
    container.querySelector("#fc-mode-all").addEventListener("click", () => {
      modeFilter = "all"; currentIdx = 0; flipped = false; draw();
    });
    container.querySelector("#switch-all-cards")?.addEventListener("click", () => {
      modeFilter = "all"; currentIdx = 0; flipped = false; draw();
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
      btn.addEventListener("click", () => {
        const rating = Number(btn.dataset.rate);
        store.recordFlashcardReview(cid, card.id, rating);
        flipped = false;
        showHint = false;
        if (modeFilter === "all") currentIdx = (currentIdx + 1) % Math.max(1, deck.length);
        draw();
      });
    });
  }

  draw();
}
