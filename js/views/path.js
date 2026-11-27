import { t } from "../i18n.js";
import { renderRichText, typesetMath, escapeHtml } from "../render.js";

export function renderPathView(container, courseObj, store) {
  const lang = store.progress.lang;
  const cid = courseObj.course.id;

  if (store.ui.activeNodeId) {
    const node = (courseObj.learningPath || []).find((n) => n.id === store.ui.activeNodeId);
    if (node) {
      renderLessonPlayer(container, courseObj, node, store, lang);
      return;
    }
    store.ui.activeNodeId = null;
  }

  const topics = [...(courseObj.topics || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  const nodes = [...(courseObj.learningPath || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  const doneMap = store.progress.completedNodes[cid] || {};
  const firstUnfinishedId = nodes.find((n) => !doneMap[n.id])?.id;

  const groupedHtml = topics.map((topic) => {
    const topicNodes = nodes.filter((n) => n.topicId === topic.id);
    if (!topicNodes.length) return "";
    return `
      <section class="path-chapter">
        <div class="card" style="margin-bottom:14px; border-left:4px solid var(--accent);">
          <div class="row-between">
            <div>
              <h3 style="margin:0;">${topic.title}</h3>
              <p class="muted" style="margin:4px 0 0; font-size:0.88rem;">${topic.description || ""}</p>
            </div>
            <span class="badge">${topicNodes.filter((n) => doneMap[n.id]).length}/${topicNodes.length}</span>
          </div>
        </div>
        <div class="path-nodes">
          ${topicNodes.map((n, idx) => {
            const isDone = !!doneMap[n.id];
            const isNext = n.id === firstUnfinishedId;
            return `
              <div class="path-node-wrap">
                <div class="path-node ${isDone ? "done" : ""} ${isNext ? "next" : ""}" data-node-id="${n.id}">
                  <div class="row-gap" style="flex-wrap:nowrap;">
                    <div class="node-circle">${isDone ? "✓" : idx + 1}</div>
                    <div>
                      <strong>${n.title}</strong>
                      <div class="muted" style="font-size:0.8rem;">~${n.estimatedMinutes || 5} min · +${n.xp || 50} XP</div>
                    </div>
                  </div>
                  <span class="btn btn-sm ${isDone ? "btn-secondary" : "btn-primary"}">
                    ${isDone ? t(lang, "reviewNode") : t(lang, "startNode")}
                  </span>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </section>
    `;
  }).join("");

  container.innerHTML = groupedHtml || `<div class="card muted">${t(lang, "noDataYet")}</div>`;
  typesetMath(container);

  container.querySelectorAll("[data-node-id]").forEach((el) => {
    el.addEventListener("click", () => {
      store.ui.activeNodeId = el.dataset.nodeId;
      renderPathView(container, courseObj, store);
    });
  });
}

function renderLessonPlayer(container, courseObj, node, store, lang) {
  let stepIdx = 0;
  let revealed = false;
  let checkSubmitted = false;
  let selectedIndices = new Set();
  let numericVal = "";

  const steps = node.steps || [];

  function draw() {
    const step = steps[stepIdx];
    if (!step) {
      store.ui.activeNodeId = null;
      renderPathView(container, courseObj, store);
      return;
    }

    const pct = Math.round(((stepIdx + 1) / Math.max(1, steps.length)) * 100);
    let bodyHtml = "";

    if (step.type === "concept") {
      bodyHtml = `
        <h3>${step.title || ""}</h3>
        <div>${renderRichText(step.body)}</div>
      `;
    } else if (step.type === "interactive_reveal") {
      bodyHtml = `
        <span class="badge">💡 Brilliant-Style Intuition</span>
        <h3 class="mt-1">${step.title || ""}</h3>
        <div>${renderRichText(step.body)}</div>
        ${!revealed
          ? `<button class="btn btn-secondary mt-2" id="reveal-btn">${step.revealLabel || t(lang, "revealDefault")}</button>`
          : `<div class="feedback-box ok mt-2">${renderRichText(step.revealBody)}</div>`
        }
      `;
    } else if (step.type === "check") {
      bodyHtml = renderCheckStep(step, lang, selectedIndices, numericVal, checkSubmitted);
    }

    const isLast = stepIdx === steps.length - 1;
    const canAdvance = step.type !== "check" || checkSubmitted;

    container.innerHTML = `
      <div class="lesson-shell">
        <div class="row-between" style="margin-bottom:12px;">
          <button class="btn btn-ghost btn-sm" id="exit-lesson-btn">← ${t(lang, "tabPath")}</button>
          <span class="muted" style="font-size:0.85rem;">${t(lang, "stepOf", { a: stepIdx + 1, b: steps.length })}</span>
        </div>
        <div class="progress-track" style="margin-bottom:18px;">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>
        <div class="card">
          ${bodyHtml}
          <div class="row-between mt-3">
            <span class="badge badge-green">${t(lang, "noLivesBadge")}</span>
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
      renderPathView(container, courseObj, store);
    });

    container.querySelector("#reveal-btn")?.addEventListener("click", () => {
      revealed = true;
      draw();
    });

    container.querySelectorAll("[data-opt-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (checkSubmitted) return;
        const idx = Number(btn.dataset.optIdx);
        if (step.questionType === "multi") {
          selectedIndices.has(idx) ? selectedIndices.delete(idx) : selectedIndices.add(idx);
        } else {
          selectedIndices = new Set([idx]);
        }
        draw();
      });
    });

    const numInp = container.querySelector("#step-numeric-input");
    if (numInp) {
      numInp.addEventListener("input", (e) => { numericVal = e.target.value; });
      numInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !checkSubmitted) {
          container.querySelector("#lesson-check-btn")?.click();
        }
      });
    }

    container.querySelector("#lesson-check-btn")?.addEventListener("click", () => {
      checkSubmitted = true;
      const isOk = evaluateCheck(step, selectedIndices, numericVal);
      store.recordQuestionOutcome(courseObj.course.id, node.topicId, isOk);
      draw();
    });

    container.querySelector("#lesson-next-btn")?.addEventListener("click", () => {
      if (isLast) {
        store.completePathNode(courseObj.course.id, node.id, node.xp || 50);
        store.ui.activeNodeId = null;
        renderPathView(container, courseObj, store);
      } else {
        stepIdx += 1;
        revealed = false;
        checkSubmitted = false;
        selectedIndices = new Set();
        numericVal = "";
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

function renderCheckStep(step, lang, selectedIndices, numericVal, submitted) {
  const isOk = submitted && evaluateCheck(step, selectedIndices, numericVal);
  let inputHtml = "";

  if (step.questionType === "numeric") {
    inputHtml = `<input type="text" id="step-numeric-input" value="${escapeHtml(numericVal)}" placeholder="${t(lang, "enterNumber")}" ${submitted ? "disabled" : ""} />`;
  } else {
    const hint = step.questionType === "multi" ? `<p class="muted" style="font-size:0.82rem;">${t(lang, "selectAllApply")}</p>` : "";
    const options = (step.options || []).map((opt, idx) => {
      let cls = "option-btn";
      if (selectedIndices.has(idx)) cls += " selected";
      if (submitted) {
        const isCorrectOpt = step.questionType === "multi"
          ? (step.correctIndices || []).includes(idx)
          : idx === step.correctIndex;
        if (isCorrectOpt) cls += " correct";
        else if (selectedIndices.has(idx)) cls += " wrong";
      }
      return `<button class="${cls}" data-opt-idx="${idx}" ${submitted ? "disabled" : ""}>${renderRichText(opt)}</button>`;
    }).join("");
    inputHtml = hint + options;
  }

  const expectedNumericNote = submitted && !isOk && step.questionType === "numeric"
    ? `<div class="mt-1"><strong>Expected:</strong> <code>${step.correctAnswer}</code></div>`
    : "";

  const feedback = submitted
    ? `<div class="feedback-box ${isOk ? "ok" : "bad"}">
        <strong>${isOk ? t(lang, "correctMsg") : t(lang, "incorrectMsg")}</strong>
        ${expectedNumericNote}
        <div class="mt-1">${renderRichText(step.explanation || "")}</div>
      </div>`
    : "";

  return `
    <span class="badge">🎯 Quick Check</span>
    <div class="mt-2">${renderRichText(step.prompt)}</div>
    <div class="mt-2">${inputHtml}</div>
    ${feedback}
  `;
}
