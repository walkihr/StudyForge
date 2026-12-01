import { t } from "../i18n.js";
import { renderRichText, typesetMath, escapeHtml } from "../render.js";

function shuffleIndices(len) {
  const arr = Array.from({ length: len }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function renderExamView(container, courseObj, store) {
  const lang = store.progress.lang;
  const cid = courseObj.course.id;
  const allQuestions = courseObj.examQuestions || [];

  let phase = "setup";
  let mode = "practice";
  let topicFilter = "all";
  let diffFilter = "all";
  let sessionQs = [];
  let answers = {};
  let optionPerms = {};
  let startTime = 0;
  let timerInterval = null;
  let lastSummary = null;
  let lastResultId = null;

  function cleanupTimer() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = null;
  }

  function startSession() {
    sessionQs = allQuestions.filter((q) => {
      if (topicFilter !== "all" && q.topicId !== topicFilter) return false;
      if (diffFilter !== "all" && q.difficulty !== diffFilter) return false;
      return true;
    });
    if (!sessionQs.length) return;
    answers = {};
    optionPerms = {};
    for (const q of sessionQs) {
      answers[q.id] = { selected: new Set(), numeric: "", openText: "", checked: false, selfScore: null };
      if (Array.isArray(q.options)) {
        optionPerms[q.id] = shuffleIndices(q.options.length);
      }
    }
    startTime = Date.now();
    lastResultId = null;
    phase = "active";
    draw();
  }

  function gradeQuestion(q, ans) {
    const pts = q.points || 1;
    if (q.questionType === "open") return ans.selfScore ?? 0;
    if (q.questionType === "numeric") {
      const val = Number(String(ans.numeric).replace(",", "."));
      if (Number.isNaN(val) || ans.numeric.trim() === "") return 0;
      return Math.abs(val - q.correctAnswer) <= (q.tolerance ?? 0.01) ? pts : 0;
    }
    if (q.questionType === "multi") {
      const expected = [...(q.correctIndices || [])].sort().join(",");
      const actual = [...ans.selected].sort().join(",");
      return expected === actual ? pts : 0;
    }
    return ans.selected.has(q.correctIndex) ? pts : 0;
  }

  function computeTotals() {
    let earned = 0;
    let total = 0;
    for (const q of sessionQs) {
      total += q.points || 1;
      earned += gradeQuestion(q, answers[q.id]);
    }
    return { earned, total, pct: total ? Math.round((earned / total) * 100) : 0 };
  }

  function finishExam() {
    cleanupTimer();
    const durationSec = Math.round((Date.now() - startTime) / 1000);
    for (const q of sessionQs) {
      const pts = q.points || 1;
      const g = gradeQuestion(q, answers[q.id]);
      if (mode === "simulation" && q.questionType !== "open") {
        store.recordQuestionOutcome(cid, q.topicId, g >= pts * 0.5);
      }
    }
    const totals = computeTotals();
    lastResultId = store.recordExamResult(cid, mode, totals.earned, totals.total, durationSec);
    lastSummary = { ...totals, durationSec };
    phase = "summary";
    draw();
  }

  function draw() {
    if (phase === "setup") {
      const topicOptions = (courseObj.topics || [])
        .map((tp) => `<option value="${tp.id}" ${topicFilter === tp.id ? "selected" : ""}>${tp.title}</option>`)
        .join("");

      container.innerHTML = `
        <div class="card lesson-shell">
          <h3 style="margin-top:0;">${t(lang, "tabExam")}</h3>
          <div class="row-gap mt-2">
            <button class="btn ${mode === "practice" ? "btn-primary" : "btn-secondary"}" id="ex-mode-practice">${t(lang, "examModePractice")}</button>
            <button class="btn ${mode === "simulation" ? "btn-primary" : "btn-secondary"}" id="ex-mode-sim">${t(lang, "examModeSim")}</button>
          </div>
          <div class="row-gap mt-2">
            <select id="ex-topic" style="flex:1;">
              <option value="all">${t(lang, "allTopics")}</option>
              ${topicOptions}
            </select>
            <select id="ex-diff" style="width:auto;">
              <option value="all">${t(lang, "diffAll")}</option>
              <option value="easy" ${diffFilter === "easy" ? "selected" : ""}>${t(lang, "diffEasy")}</option>
              <option value="medium" ${diffFilter === "medium" ? "selected" : ""}>${t(lang, "diffMedium")}</option>
              <option value="hard" ${diffFilter === "hard" ? "selected" : ""}>${t(lang, "diffHard")}</option>
            </select>
          </div>
          <div class="row-between mt-3">
            <span class="muted">${allQuestions.length} Questions available</span>
            <button class="btn btn-primary" id="ex-start-btn">${t(lang, "startExam")} →</button>
          </div>
        </div>
      `;
      container.querySelector("#ex-mode-practice").addEventListener("click", () => { mode = "practice"; draw(); });
      container.querySelector("#ex-mode-sim").addEventListener("click", () => { mode = "simulation"; draw(); });
      container.querySelector("#ex-topic").addEventListener("change", (e) => { topicFilter = e.target.value; });
      container.querySelector("#ex-diff").addEventListener("change", (e) => { diffFilter = e.target.value; });
      container.querySelector("#ex-start-btn").addEventListener("click", startSession);
      return;
    }

    const revealAll = phase === "summary";
    const summaryBanner = phase === "summary"
      ? `<div class="card" style="border-color:var(--accent); margin-bottom:18px;">
           <div class="row-between">
             <h2 style="margin:0;">${t(lang, "examScoreSummary", lastSummary)}</h2>
             <button class="btn btn-primary" id="ex-restart-btn">New Session</button>
           </div>
           <p class="muted mt-1" style="margin-bottom:0;">⏱ ${Math.floor(lastSummary.durationSec / 60)}m ${lastSummary.durationSec % 60}s</p>
         </div>`
      : `<div class="row-between card" style="margin-bottom:18px;">
           <strong>${mode === "simulation" ? t(lang, "examModeSim") : t(lang, "examModePractice")}</strong>
           <div class="row-gap">
             <span class="badge" id="ex-timer">⏱ 00:00</span>
             <button class="btn btn-primary" id="ex-finish-btn">${t(lang, "submitExam")}</button>
           </div>
         </div>`;

    container.innerHTML = `
      <div class="lesson-shell">
        ${summaryBanner}
        ${sessionQs.map((q, idx) => renderExamQuestionCard(q, idx, answers[q.id], optionPerms[q.id], mode, revealAll, lang)).join("")}
      </div>
    `;
    typesetMath(container);

    if (phase === "active") {
      cleanupTimer();
      timerInterval = setInterval(() => {
        const el = container.querySelector("#ex-timer");
        if (!el) return cleanupTimer();
        const s = Math.round((Date.now() - startTime) / 1000);
        el.textContent = `⏱ ${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
      }, 1000);
    }

    container.querySelector("#ex-finish-btn")?.addEventListener("click", finishExam);
    container.querySelector("#ex-restart-btn")?.addEventListener("click", () => { phase = "setup"; draw(); });

    container.querySelectorAll("[data-ex-opt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (phase === "summary") return;
        const [qid, idxStr] = btn.dataset.exOpt.split(":");
        const q = sessionQs.find((x) => x.id === qid);
        const ans = answers[qid];
        if (ans.checked && mode === "practice") return;
        const origIdx = Number(idxStr);
        if (q.questionType === "multi") {
          ans.selected.has(origIdx) ? ans.selected.delete(origIdx) : ans.selected.add(origIdx);
        } else {
          ans.selected = new Set([origIdx]);
        }
        draw();
      });
    });

    container.querySelectorAll("[data-ex-num]").forEach((inp) => {
      inp.addEventListener("input", () => { answers[inp.dataset.exNum].numeric = inp.value; });
    });
    container.querySelectorAll("[data-ex-open]").forEach((inp) => {
      inp.addEventListener("input", () => { answers[inp.dataset.exOpen].openText = inp.value; });
    });

    container.querySelectorAll("[data-ex-check]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.exCheck;
        const q = sessionQs.find((x) => x.id === qid);
        const ans = answers[qid];
        ans.checked = true;
        if (q.questionType !== "open") {
          const g = gradeQuestion(q, ans);
          store.recordQuestionOutcome(cid, q.topicId, g >= (q.points || 1) * 0.5);
        }
        draw();
      });
    });

    container.querySelectorAll("[data-self-grade]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [qid, fracStr] = btn.dataset.selfGrade.split(":");
        const q = sessionQs.find((x) => x.id === qid);
        const frac = Number(fracStr);
        const firstSelfGrade = answers[qid].selfScore === null;
        answers[qid].selfScore = (q.points || 1) * frac;
        answers[qid].checked = true;
        if (firstSelfGrade) {
          store.recordQuestionOutcome(cid, q.topicId, frac >= 0.5);
        }
        if (phase === "summary" && lastResultId) {
          const totals = computeTotals();
          lastSummary = { ...lastSummary, ...totals };
          store.updateExamResult(lastResultId, totals.earned, totals.total);
        }
        draw();
      });
    });
  }

  draw();
}

function renderExamQuestionCard(q, idx, ans, perm, mode, revealAll, lang) {
  const showSol = revealAll || ans.checked;
  const pts = q.points || 1;
  const diffClass = q.difficulty === "hard" ? "badge-red" : q.difficulty === "medium" ? "badge-amber" : "badge-green";
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

  let inputHtml = "";
  if (q.questionType === "numeric") {
    inputHtml = `
      <div class="row-gap">
        <input type="text" data-ex-num="${q.id}" value="${escapeHtml(ans.numeric)}" placeholder="${t(lang, "enterNumber")}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore ${showSol ? "disabled" : ""} style="max-width:240px;" />
        ${q.unit ? `<span class="muted">${escapeHtml(q.unit)}</span>` : ""}
      </div>
    `;
  } else if (q.questionType === "open") {
    inputHtml = `<textarea rows="4" data-ex-open="${q.id}" placeholder="Notizen / Rechenweg..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore ${revealAll ? "disabled" : ""}>${escapeHtml(ans.openText)}</textarea>`;
  } else {
    const order = perm || (q.options || []).map((_, i) => i);
    inputHtml = order.map((origIdx, dispIdx) => {
      const opt = q.options[origIdx];
      let cls = "option-btn";
      if (ans.selected.has(origIdx)) cls += " selected";
      if (showSol) {
        const isCorrectOpt = q.questionType === "multi"
          ? (q.correctIndices || []).includes(origIdx)
          : origIdx === q.correctIndex;
        if (isCorrectOpt) cls += " correct";
        else if (ans.selected.has(origIdx)) cls += " wrong";
      }
      return `
        <button class="${cls}" data-ex-opt="${q.id}:${origIdx}" ${showSol ? "disabled" : ""}>
          <span class="opt-letter">${letters[dispIdx] || dispIdx + 1}</span>
          <span class="opt-text">${renderRichText(opt)}</span>
        </button>`;
    }).join("");
  }

  const rubricHtml = (q.rubric || []).length
    ? `<ul class="rich-list mt-1" style="font-size:0.86rem;">${q.rubric.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>`
    : "";

  const selfGradeHtml = q.questionType === "open" && showSol
    ? `<div class="mt-2">
         <div class="muted" style="font-size:0.84rem; margin-bottom:6px;">${t(lang, "selfGradePrompt")}</div>
         <div class="row-gap">
           <button class="btn btn-sm ${ans.selfScore === 0 ? "btn-danger" : "btn-secondary"}" data-self-grade="${q.id}:0">${t(lang, "gradeZero")}</button>
           <button class="btn btn-sm ${ans.selfScore === pts * 0.5 ? "btn-primary" : "btn-secondary"}" data-self-grade="${q.id}:0.5">${t(lang, "gradeHalf")}</button>
           <button class="btn btn-sm ${ans.selfScore === pts ? "btn-success" : "btn-secondary"}" data-self-grade="${q.id}:1">${t(lang, "gradeFull")}</button>
         </div>
       </div>`
    : "";

  let actionHtml = "";
  if (showSol) {
    actionHtml = `
      <div class="feedback-box lesson-body mt-2">
        <strong>Musterlösung${q.questionType === "numeric" ? ` (${q.correctAnswer}${q.unit ? " " + q.unit : ""})` : ""}:</strong>
        <div class="mt-1">${renderRichText(q.modelSolution || "")}</div>
        ${rubricHtml}
        ${selfGradeHtml}
      </div>`;
  } else if (mode === "practice") {
    actionHtml = `<button class="btn btn-secondary btn-sm mt-2" data-ex-check="${q.id}">${q.questionType === "open" ? t(lang, "showSolution") : t(lang, "checkAnswer")}</button>`;
  }

  return `
    <article class="card" style="margin-bottom:16px;">
      <div class="row-between" style="margin-bottom:10px;">
        <strong>Aufgabe ${idx + 1}</strong>
        <div class="row-gap">
          <span class="badge ${diffClass}">${q.difficulty || "medium"}</span>
          <span class="badge">${t(lang, "pointsLabel", { pts })}</span>
        </div>
      </div>
      <div class="lesson-body">${renderRichText(q.prompt)}</div>
      <div class="mt-2">${inputHtml}</div>
      ${actionHtml}
    </article>
  `;
}
