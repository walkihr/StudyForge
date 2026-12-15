import { t } from "../i18n.js";
import { renderRichText, typesetMath, escapeHtml } from "../render.js";
import { RARITY_META } from "../store.js";
import { getRelicState } from "../relic.js";

function shuffleIndices(len) {
  const arr = Array.from({ length: len }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function renderPathView(container, courseObj, store) {
  const lang = store.progress.lang;
  const cid = courseObj.course.id;
  let minRarity = "all";

  function drawMap() {
    if (store.ui.activeNodeId) {
      const node = (courseObj.learningPath || []).find((n) => n.id === store.ui.activeNodeId);
      if (node) {
        renderLessonPlayer(container, courseObj, node, store, lang, drawMap);
        return;
      }
      store.ui.activeNodeId = null;
    }

    const topics = [...(courseObj.topics || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    const allNodes = [...(courseObj.learningPath || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    const doneMap = store.progress.completedNodes?.[cid] || {};
    const nodes = allNodes.filter((n) => store.meetsRarity(cid, n, minRarity));
    const firstUnfinishedId = nodes.find((n) => !doneMap[n.id])?.id;

    const filterBarHtml = allNodes.length
      ? `<div class="row-between card" style="margin-bottom:18px; padding:12px 16px;">
           <span class="muted" style="font-size:0.84rem;">Click a node's loot gem to set Klausur priority · ✏️ to rename</span>
           <div class="rarity-bar">
             <button class="rarity-btn r-common ${minRarity === "all" ? "active" : ""}" data-lp-rarity="all">All (${allNodes.length})</button>
             <button class="rarity-btn r-uncommon ${minRarity === "uncommon" ? "active" : ""}" data-lp-rarity="uncommon">🟢 Uncommon+</button>
             <button class="rarity-btn r-rare ${minRarity === "rare" ? "active" : ""}" data-lp-rarity="rare">🔵 Rare+</button>
             <button class="rarity-btn r-epic ${minRarity === "epic" ? "active" : ""}" data-lp-rarity="epic">🟣 Epic+</button>
             <button class="rarity-btn r-legendary ${minRarity === "legendary" ? "active" : ""}" data-lp-rarity="legendary">🟠 Legendary</button>
           </div>
         </div>`
      : "";

    const groupedHtml = topics.map((topic) => {
      const topicNodes = nodes.filter((n) => n.topicId === topic.id);
      if (!topicNodes.length) return "";
      const doneInTopic = topicNodes.filter((n) => doneMap[n.id]).length;
      const topicPct = Math.round((doneInTopic / topicNodes.length) * 100);

      return `
        <section class="path-chapter">
          <div class="card" style="margin-bottom:14px; border-left:4px solid var(--accent);">
            <div class="row-between">
              <div>
                <div class="row-gap">
                  <h3 style="margin:0;">${escapeHtml(topic.title)}</h3>
                  <button class="btn btn-ghost btn-sm" data-quick-rename-topic="${escapeHtml(topic.id)}" title="Rename Chapter">✏️</button>
                </div>
                <p class="muted" style="margin:4px 0 0; font-size:0.88rem;">${escapeHtml(topic.description || "")}</p>
              </div>
              <span class="badge ${topicPct === 100 ? "badge-green" : ""}">${doneInTopic}/${topicNodes.length}</span>
            </div>
            <div class="progress-track mt-2"><div class="progress-fill" style="width:${topicPct}%"></div></div>
          </div>
          <div class="path-nodes">
            ${topicNodes.map((n, idx) => {
              const isDone = !!doneMap[n.id];
              const isNext = n.id === firstUnfinishedId;
              const rarity = store.getItemRarity(cid, n);
              const rm = RARITY_META[rarity];
              const rarityCls = rarity !== "common" ? `card-rarity-${rarity}` : "";
              return `
                <div class="path-node-wrap">
                  <div class="path-node ${isDone ? "done" : ""} ${isNext ? "next" : ""} ${rarityCls}" data-node-id="${escapeHtml(n.id)}">
                    <div class="row-gap" style="flex-wrap:nowrap; min-width:0;">
                      <div class="node-circle">${isDone ? "✓" : idx + 1}</div>
                      <div style="min-width:0;">
                        <strong style="color:${rarity !== "common" ? rm.color : "inherit"};">${escapeHtml(n.title)}</strong>
                        <div class="muted" style="font-size:0.8rem;">~${n.estimatedMinutes || 5} min · ${(n.steps || []).length} steps · +${n.xp || 50} XP</div>
                      </div>
                    </div>
                    <div class="row-gap" style="flex-wrap:nowrap; flex-shrink:0;">
                      <button class="btn btn-ghost btn-sm" data-quick-rename-node="${escapeHtml(n.id)}" title="Rename Module">✏️</button>
                      <button class="rarity-btn r-${rarity} ${rarity !== "common" ? "active" : ""}" data-cycle-rarity="${escapeHtml(n.id)}" title="Click to cycle importance: ${rm.label}">${rm.icon}</button>
                      <span class="btn btn-sm ${isDone ? "btn-secondary" : "btn-primary"}">
                        ${isDone ? t(lang, "reviewNode") : t(lang, "startNode")}
                      </span>
                    </div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </section>
      `;
    }).join("");

    container.innerHTML = filterBarHtml + (groupedHtml || `<div class="card muted">${t(lang, "noDataYet")}</div>`);
    typesetMath(container);

    container.querySelectorAll("[data-lp-rarity]").forEach((btn) => {
      btn.addEventListener("click", () => {
        minRarity = btn.dataset.lpRarity;
        drawMap();
      });
    });

    container.querySelectorAll("[data-quick-rename-topic]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const tp = topics.find((x) => x.id === btn.dataset.quickRenameTopic);
        if (!tp) return;
        const nextTitle = prompt("Rename Chapter:", tp.title);
        if (nextTitle && nextTitle.trim()) {
          store.renameTopic(cid, tp.id, nextTitle, tp.description);
        }
      });
    });

    container.querySelectorAll("[data-quick-rename-node]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const nd = allNodes.find((x) => x.id === btn.dataset.quickRenameNode);
        if (!nd) return;
        const nextTitle = prompt("Rename Learning Path Module:", nd.title);
        if (nextTitle && nextTitle.trim()) {
          store.renamePathNode(cid, nd.id, nextTitle);
        }
      });
    });

    container.querySelectorAll("[data-cycle-rarity]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const node = allNodes.find((x) => x.id === btn.dataset.cycleRarity);
        if (node) {
          store.cycleItemRarity(cid, node);
          drawMap();
        }
      });
    });

    container.querySelectorAll("[data-node-id]").forEach((el) => {
      el.addEventListener("click", () => {
        store.ui.activeNodeId = el.dataset.nodeId;
        drawMap();
      });
    });
  }

  drawMap();
}

function renderLessonPlayer(container, courseObj, node, store, lang, onExit) {
  const cid = courseObj.course.id;
  const steps = node.steps || [];

  const createQueueEntry = (stepIndex, isRetry = false) => {
    const s = steps[stepIndex];
    return {
      stepIndex,
      isRetry,
      revealed: false,
      checkSubmitted: false,
      selectedIndices: new Set(),
      numericVal: "",
      perm: s?.type === "check" && Array.isArray(s.options) ? shuffleIndices(s.options.length) : []
    };
  };

  const queue = steps.map((_, idx) => createQueueEntry(idx, false));
  let qIdx = 0;

  function draw() {
    const entry = queue[qIdx];
    if (!entry) {
      store.ui.activeNodeId = null;
      onExit();
      return;
    }

    const step = steps[entry.stepIndex];
    const rarity = store.getItemRarity(cid, node);
    const relic = getRelicState(store.progress.xp);
    const cardRarityCls = rarity !== "common" ? `card-rarity-${rarity}` : "";
    let cardKindClass = "kind-concept";
    let bodyHtml = "";

    if (step.type === "concept") {
      cardKindClass = "kind-concept";
      bodyHtml = `
        <span class="badge badge-cyan">📘 Concept</span>
        <h2 class="lesson-title">${escapeHtml(step.title || "")}</h2>
        <div class="lesson-body">${renderRichText(step.body)}</div>
      `;
    } else if (step.type === "interactive_reveal") {
      cardKindClass = "kind-reveal";
      bodyHtml = `
        <span class="badge badge-amber">💡 Think First</span>
        <h2 class="lesson-title">${escapeHtml(step.title || "")}</h2>
        <div class="lesson-body">${renderRichText(step.body)}</div>
        ${!entry.revealed
          ? `<button class="reveal-trigger mt-3" id="reveal-btn">✨ ${escapeHtml(step.revealLabel || t(lang, "revealDefault"))}</button>`
          : `<div class="feedback-box ok lesson-body mt-3">${renderRichText(step.revealBody)}</div>`
        }
      `;
    } else if (step.type === "check") {
      cardKindClass = "kind-check";
      bodyHtml = renderCheckStep(step, entry, lang);
    }

    const isLast = qIdx === queue.length - 1;
    const canAdvance = step.type !== "check" || entry.checkSubmitted;

    const segmentsHtml = queue.map((item, idx) => {
      let cls = "step-seg";
      if (idx < qIdx) cls += " done";
      else if (idx === qIdx) cls += " current";
      else if (item.isRetry) cls += " retry";
      return `<div class="${cls}"></div>`;
    }).join("");

    const rarityControlsHtml = ["uncommon", "rare", "epic", "legendary"].map((r) => {
      const m = RARITY_META[r];
      return `<button class="rarity-btn r-${r} ${rarity === r ? "active" : ""}" data-set-node-rarity="${r}" title="Set importance: ${m.label}">${m.icon} ${m.label}</button>`;
    }).join("");

    container.innerHTML = `
      <div class="lesson-shell">
        <div class="row-between" style="margin-bottom:10px;">
          <button class="btn btn-ghost btn-sm" id="exit-lesson-btn">← ${t(lang, "tabPath")}</button>
          <span class="muted" style="font-size:0.85rem;">${escapeHtml(node.title)} · ${t(lang, "stepOf", { a: qIdx + 1, b: queue.length })}</span>
        </div>
        <div class="step-segments">${segmentsHtml}</div>
        <div class="card lesson-card ${cardKindClass} ${cardRarityCls}">
          <div class="row-between" style="margin-bottom:10px;">
            <div class="rarity-bar">${rarityControlsHtml}</div>
            <span class="badge" title="${relic.lore}">${relic.icon} ${relic.name} (${relic.pct}%)</span>
          </div>
          ${bodyHtml}
          <div class="row-between mt-3">
            <div class="row-gap">
              ${qIdx > 0 ? `<button class="btn btn-secondary btn-sm" id="lesson-prev-btn">← Back</button>` : ""}
              <span class="badge badge-green">${t(lang, "noLivesBadge")}</span>
            </div>
            ${canAdvance
              ? `<button class="btn btn-primary" id="lesson-next-btn">${isLast ? t(lang, "finishNode", { xp: node.xp || 50 }) : t(lang, "nextStep")} →</button>`
              : `<button class="btn btn-primary" id="lesson-check-btn">${t(lang, "checkAnswer")}</button>`
            }
          </div>
        </div>
      </div>
    `;
    typesetMath(container);

    container.querySelector("#exit-lesson-btn").addEventListener("click", () => {
      store.ui.activeNodeId = null;
      onExit();
    });

    container.querySelectorAll("[data-set-node-rarity]").forEach((btn) => {
      btn.addEventListener("click", () => {
        store.setItemRarity(cid, node, btn.dataset.setNodeRarity);
        draw();
      });
    });

    container.querySelector("#lesson-prev-btn")?.addEventListener("click", () => {
      if (qIdx > 0) { qIdx -= 1; draw(); }
    });

    container.querySelector("#reveal-btn")?.addEventListener("click", () => {
      entry.revealed = true;
      draw();
    });

    container.querySelectorAll("[data-opt-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (entry.checkSubmitted) return;
        const origIdx = Number(btn.dataset.optIdx);
        if (step.questionType === "multi") {
          entry.selectedIndices.has(origIdx) ? entry.selectedIndices.delete(origIdx) : entry.selectedIndices.add(origIdx);
        } else {
          entry.selectedIndices = new Set([origIdx]);
        }
        draw();
      });
    });

    const numInp = container.querySelector("#step-numeric-input");
    if (numInp) {
      numInp.addEventListener("input", (e) => { entry.numericVal = e.target.value; });
      numInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !entry.checkSubmitted) {
          container.querySelector("#lesson-check-btn")?.click();
        }
      });
    }

    container.querySelector("#lesson-check-btn")?.addEventListener("click", () => {
      entry.checkSubmitted = true;
      const isOk = evaluateCheck(step, entry.selectedIndices, entry.numericVal);
      if (!isOk) {
        queue.push(createQueueEntry(entry.stepIndex, true));
      }
      store.recordQuestionOutcome(cid, node.topicId, isOk);
      draw();
    });

    container.querySelector("#lesson-next-btn")?.addEventListener("click", () => {
      if (isLast) {
        store.completePathNode(cid, node.id, node.xp || 50);
        store.ui.activeNodeId = null;
        onExit();
      } else {
        qIdx += 1;
        draw();
      }
    });
  }

  draw();
}

function evaluateCheck(step, selectedIndices, numericVal) {
  if (step.questionType === "numeric") {
    const parsed = Number(String(numericVal).replace(",", "."));
    if (Number.isNaN(parsed) || numericVal.trim() === "") return false;
    return Math.abs(parsed - step.correctAnswer) <= (step.tolerance ?? 0.01);
  }
  if (step.questionType === "multi") {
    const expected = [...(step.correctIndices || [])].sort().join(",");
    const actual = [...selectedIndices].sort().join(",");
    return expected === actual;
  }
  return selectedIndices.has(step.correctIndex);
}

function renderCheckStep(step, entry, lang) {
  const { selectedIndices, numericVal, checkSubmitted: submitted, perm, isRetry } = entry;
  const isOk = submitted && evaluateCheck(step, selectedIndices, numericVal);
  let inputHtml = "";

  if (step.questionType === "numeric") {
    inputHtml = `<input type="text" id="step-numeric-input" value="${escapeHtml(numericVal)}" placeholder="${t(lang, "enterNumber")}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore="true" data-form-type="other" ${submitted ? "disabled" : ""} />`;
  } else {
    const hint = step.questionType === "multi" ? `<p class="muted" style="font-size:0.84rem;">${t(lang, "selectAllApply")}</p>` : "";
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const options = perm.map((origIdx, dispIdx) => {
      const opt = step.options[origIdx];
      let cls = "option-btn";
      if (selectedIndices.has(origIdx)) cls += " selected";
      if (submitted) {
        const isCorrectOpt = step.questionType === "multi"
          ? (step.correctIndices || []).includes(origIdx)
          : origIdx === step.correctIndex;
        if (isCorrectOpt) cls += " correct";
        else if (selectedIndices.has(origIdx)) cls += " wrong";
      }
      return `
        <button class="${cls}" data-opt-idx="${origIdx}" ${submitted ? "disabled" : ""}>
          <span class="opt-letter">${letters[dispIdx] || dispIdx + 1}</span>
          <span class="opt-text">${renderRichText(opt)}</span>
        </button>`;
    }).join("");
    inputHtml = hint + options;
  }

  const expectedNumericNote = submitted && !isOk && step.questionType === "numeric"
    ? `<div class="mt-1"><strong>Expected:</strong> <code>${step.correctAnswer}</code></div>`
    : "";

  const retryHint = submitted && !isOk
    ? `<div class="mt-1"><span class="badge badge-amber">🔁 Queued at end to retry</span></div>`
    : "";

  const feedback = submitted
    ? `<div class="feedback-box ${isOk ? "ok" : "bad"} lesson-body">
        <strong>${isOk ? t(lang, "correctMsg") : t(lang, "incorrectMsg")}</strong>
        ${retryHint}
        ${expectedNumericNote}
        <div class="mt-1">${renderRichText(step.explanation || "")}</div>
      </div>`
    : "";

  return `
    <span class="badge ${isRetry ? "badge-amber" : ""}">${isRetry ? "🔁 Retry Missed Question" : "🎯 Quick Check"}</span>
    <div class="lesson-body mt-2">${renderRichText(step.prompt)}</div>
    <div class="mt-2">${inputHtml}</div>
    ${feedback}
  `;
}
