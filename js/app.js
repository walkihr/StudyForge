import { store } from "./store.js";
import { t } from "./i18n.js";
import { parseAndValidateCourseJson, mergeCourseChunk } from "./merger.js";
import { escapeHtml } from "./render.js";
import { getRelicState } from "./relic.js";
import {
  extractTextFromFile,
  sliceScriptSmart,
  sliceByManualRanges,
  extractDetectedPageRangesText,
  buildChunkPrompt
} from "./script-studio.js";
import {
  AI_PRESETS,
  getSavedAiConfig,
  saveAiConfig,
  listGeminiModels,
  generateCourseJsonWithRetry
} from "./ai-client.js";
import {
  getSyncStatus,
  getSavedFirebaseConfig,
  saveFirebaseConfig,
  parseLooseFirebaseConfig,
  initFirebaseSync,
  signInEmail,
  signUpEmail,
  signOutUser
} from "./firebase-sync.js";
import { renderLanding } from "./views/landing.js";
import { renderPathView } from "./views/path.js";
import { renderFlashcardsView } from "./views/flashcards.js";
import { renderFormulasView } from "./views/formulas.js";
import { renderExamView } from "./views/exam.js";
import { renderStatsView } from "./views/stats.js";

const root = document.getElementById("app-root");
let pendingMerge = null;
let studioChunks = [];
let studioChunkIdx = 0;
let studioCopiedSet = new Set();
let aiAbortController = null;
let editingTopicId = null;
let editingNodeId = null;
let editingStepKey = null;
let toastTimer = null;

function applyStaticI18n() {
  const lang = store.progress.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(lang, el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(lang, el.dataset.i18nPlaceholder);
  });
  document.getElementById("lang-toggle-btn").textContent = lang.toUpperCase();
}

function updateSyncBadge() {
  const { user, isAuthChecked, diag } = getSyncStatus();
  const dot = document.getElementById("sync-dot");
  const label = document.getElementById("sync-label");
  if (!dot || !label) return;

  if (user) {
    dot.className = diag?.lastError ? "sync-dot offline" : "sync-dot online";
    label.textContent = user.email.split("@")[0];
  } else if (!isAuthChecked) {
    dot.className = "sync-dot offline";
    label.textContent = "Connecting...";
  } else {
    dot.className = "sync-dot offline";
    label.textContent = "Local";
  }
}

function updateRelicHud(xpEvent = null) {
  const relic = getRelicState(store.progress.xp);
  const pill = document.getElementById("nav-relic-btn");
  const iconEl = document.getElementById("relic-pill-icon");
  const nameEl = document.getElementById("relic-pill-name");
  const fillEl = document.getElementById("relic-pill-fill");

  if (iconEl) iconEl.textContent = relic.icon;
  if (nameEl) nameEl.textContent = `${relic.name} (${relic.pct}%)`;
  if (fillEl) fillEl.style.width = `${relic.pct}%`;
  if (pill) pill.title = `${relic.icon} ${relic.name} — ${relic.currentInStage}/${relic.neededForStage} XP (${relic.xpToNext} XP to next stage)`;

  if (xpEvent && xpEvent.amount > 0) {
    if (pill) {
      pill.classList.remove("relic-pulse");
      void pill.offsetWidth;
      pill.classList.add("relic-pulse");
    }
    const prevRelic = getRelicState(xpEvent.prevXp);
    const evolved = prevRelic.id !== relic.id || prevRelic.astralRank !== relic.astralRank;
    const toast = document.getElementById("xp-toast");
    if (toast) {
      toast.className = `xp-toast${evolved ? " evolved" : ""}`;
      toast.innerHTML = evolved
        ? `${relic.icon} <strong>Forged!</strong> +${xpEvent.amount} XP → <strong>${escapeHtml(relic.name)}</strong>!`
        : `${relic.icon} +${xpEvent.amount} XP · ${escapeHtml(relic.name)} (${relic.pct}%)`;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.add("hidden"), evolved ? 4200 : 2400);
    }
  }
}

function applyCourseAppearance(courseObj) {
  if (courseObj) {
    document.body.dataset.courseTheme = courseObj.course.theme || "azeroth";
    document.documentElement.style.setProperty("--accent", courseObj.course.accentColor || "#c88a1e");
  } else {
    document.body.dataset.courseTheme = "azeroth";
    document.documentElement.style.removeProperty("--accent");
  }
}

function renderApp() {
  applyStaticI18n();
  updateSyncBadge();
  updateRelicHud(null);
  const lang = store.progress.lang;

  if (store.ui.view === "stats") {
    applyCourseAppearance(null);
    renderStatsView(root, store);
    return;
  }

  if (store.ui.view === "course" && store.courses[store.ui.courseId]) {
    const courseObj = store.courses[store.ui.courseId];
    applyCourseAppearance(courseObj);
    const tab = store.ui.tab;
    root.innerHTML = `
      <div class="course-header">
        <div class="row-between">
          <div class="row-gap">
            <button class="btn btn-secondary btn-sm" id="back-hub-btn">${t(lang, "backToHub")}</button>
            <h2 style="margin:0;">${courseObj.course.icon || "📘"} ${escapeHtml(courseObj.course.title)}</h2>
          </div>
          <div class="row-gap">
            <button class="btn btn-secondary btn-sm" id="customize-course-btn">🎨 Customize</button>
            <button class="btn btn-secondary btn-sm" id="manage-chapters-btn">⚙️ Manage Chapters</button>
            <span class="badge badge-green">${t(lang, "noLivesBadge")}</span>
          </div>
        </div>
        <div class="tabs">
          <button class="tab-btn ${tab === "path" ? "active" : ""}" data-tab="path">🛤️ ${t(lang, "tabPath")}</button>
          <button class="tab-btn ${tab === "cards" ? "active" : ""}" data-tab="cards">🗂️ ${t(lang, "tabCards")}</button>
          <button class="tab-btn ${tab === "formulas" ? "active" : ""}" data-tab="formulas">📐 ${t(lang, "tabFormulas")}</button>
          <button class="tab-btn ${tab === "exam" ? "active" : ""}" data-tab="exam">📝 ${t(lang, "tabExam")}</button>
        </div>
      </div>
      <div id="course-tab-body"></div>
    `;

    root.querySelector("#back-hub-btn").addEventListener("click", () => {
      store.ui.view = "landing";
      store.ui.activeNodeId = null;
      renderApp();
    });
    root.querySelector("#customize-course-btn").addEventListener("click", () => {
      openCustomizeCourseModal(courseObj.course.id);
    });
    root.querySelector("#manage-chapters-btn").addEventListener("click", () => {
      editingTopicId = null;
      editingNodeId = null;
      editingStepKey = null;
      openManageChaptersModal(courseObj.course.id);
    });
    root.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        store.ui.tab = btn.dataset.tab;
        store.ui.activeNodeId = null;
        renderApp();
      });
    });

    const tabBody = root.querySelector("#course-tab-body");
    if (tab === "path") renderPathView(tabBody, courseObj, store);
    else if (tab === "cards") renderFlashcardsView(tabBody, courseObj, store);
    else if (tab === "formulas") renderFormulasView(tabBody, courseObj, store);
    else if (tab === "exam") renderExamView(tabBody, courseObj, store);
    return;
  }

  applyCourseAppearance(null);
  renderLanding(root, store, {
    onLoadDemo: loadDemoCourse,
    onOpenImport: () => openModal("import-modal"),
    onCustomizeCourse: (id) => openCustomizeCourseModal(id),
    onOpenCourse: (id) => {
      store.ui.view = "course";
      store.ui.courseId = id;
      store.ui.tab = "path";
      renderApp();
    },
    onExportCourse: (id) => {
      const data = JSON.stringify(store.courses[id], null, 2);
      const blob = new Blob([data], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${id}.json`;
      a.click();
    }
  });
}

function openCustomizeCourseModal(courseId) {
  const c = store.courses[courseId];
  if (!c) return;
  document.getElementById("cust-course-id").value = courseId;
  document.getElementById("cust-title").value = c.course.title || "";
  document.getElementById("cust-subtitle").value = c.course.subtitle || "";
  document.getElementById("cust-icon").value = c.course.icon || "📘";
  const color = c.course.accentColor || "#c88a1e";
  document.getElementById("cust-color").value = color;
  document.getElementById("cust-theme").value = c.course.theme || "azeroth";
  document.querySelectorAll("#cust-swatches .swatch-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.swatch.toLowerCase() === color.toLowerCase());
  });
  openModal("customize-course-modal");
}

function openManageChaptersModal(courseId) {
  const c = store.courses[courseId];
  if (!c) return;
  document.getElementById("manage-chapters-title").textContent = `⚙️ Chapters in "${c.course.title}"`;
  const body = document.getElementById("manage-chapters-body");
  const resetBox = document.getElementById("manage-reset-box");
  const otherCourses = Object.values(store.courses).filter((x) => x.course.id !== courseId);
  const topics = [...(c.topics || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

  if (!topics.length) {
    body.innerHTML = `<p class="muted">No chapters in this course yet.</p>`;
  } else {
    body.innerHTML = topics.map((tp, tIdx) => {
      const topicNodes = (c.learningPath || [])
        .filter((x) => x.topicId === tp.id)
        .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
      const cCount = (c.flashcards || []).filter((x) => x.topicId === tp.id).length;
      const fCount = (c.formulas || []).filter((x) => x.topicId === tp.id).length;
      const eCount = (c.examQuestions || []).filter((x) => x.topicId === tp.id).length;

      const isEditing = editingTopicId === tp.id;
      const headerHtml = isEditing
        ? `<div class="field" style="flex:1;">
             <input type="text" data-rename-title="${escapeHtml(tp.id)}" value="${escapeHtml(tp.title)}" autocomplete="off" data-lpignore="true" data-1p-ignore data-bwignore="true" />
             <input type="text" class="mt-1" data-rename-desc="${escapeHtml(tp.id)}" value="${escapeHtml(tp.description || "")}" placeholder="Description..." autocomplete="off" data-lpignore="true" data-1p-ignore data-bwignore="true" />
             <div class="row-gap mt-1">
               <button class="btn btn-primary btn-sm" data-save-topic="${escapeHtml(tp.id)}" type="button">Save</button>
               <button class="btn btn-secondary btn-sm" data-cancel-topic type="button">Cancel</button>
             </div>
           </div>`
        : `<div>
             <strong>${escapeHtml(tp.title)}</strong>
             <div class="muted" style="font-size:0.8rem;">
               ${topicNodes.length} path modules · ${cCount} cards · ${fCount} formulas · ${eCount} exam Qs
             </div>
           </div>`;

      const moveHtml = otherCourses.length
        ? `<div class="row-gap" style="flex-wrap:nowrap;">
             <select class="btn-sm" data-move-select="${escapeHtml(tp.id)}" style="width:auto; max-width:170px; padding:6px 8px;">
               ${otherCourses.map((oc) => `<option value="${escapeHtml(oc.course.id)}">${escapeHtml(oc.course.title)}</option>`).join("")}
             </select>
             <button class="btn btn-secondary btn-sm" data-move-btn="${escapeHtml(tp.id)}" type="button">Move →</button>
           </div>`
        : "";

      const nodesHtml = topicNodes.length
        ? `<details class="mt-1" open>
             <summary class="muted" style="cursor:pointer; font-size:0.82rem;">Learning Path Modules (${topicNodes.length})</summary>
             <div class="mt-1" style="display:flex; flex-direction:column; gap:6px;">
               ${topicNodes.map((nd, nIdx) => {
                 const stepsHtml = (nd.steps || []).some((s) => s.title)
                   ? `<details style="margin-top:4px; padding-left:10px;">
                        <summary class="muted" style="cursor:pointer; font-size:0.76rem;">Step Titles (${(nd.steps || []).length})</summary>
                        <div style="display:flex; flex-direction:column; gap:4px; margin-top:4px;">
                          ${(nd.steps || []).map((st, sIdx) => {
                            const skey = `${nd.id}:${sIdx}`;
                            if (!st.title) return "";
                            return editingStepKey === skey
                              ? `<div class="row-gap">
                                   <input type="text" style="flex:1; padding:4px 8px; font-size:0.8rem;" data-step-inp="${escapeHtml(skey)}" value="${escapeHtml(st.title)}" autocomplete="off" data-lpignore="true" data-1p-ignore data-bwignore="true" />
                                   <button class="btn btn-primary btn-sm" data-save-step="${escapeHtml(skey)}" type="button">Save</button>
                                   <button class="btn btn-secondary btn-sm" data-cancel-step type="button">✕</button>
                                 </div>`
                              : `<div class="row-between" style="font-size:0.78rem; padding:2px 6px; background:rgba(255,255,255,0.03); border-radius:6px;">
                                   <span class="muted">${sIdx + 1}. ${escapeHtml(st.title)}</span>
                                   <button class="btn btn-ghost btn-sm" style="padding:2px 6px;" data-edit-step="${escapeHtml(skey)}" type="button">✏️</button>
                                 </div>`;
                          }).join("")}
                        </div>
                      </details>`
                   : "";

                 return editingNodeId === nd.id
                   ? `<div class="row-gap">
                        <input type="text" style="flex:1;" data-node-title-inp="${escapeHtml(nd.id)}" value="${escapeHtml(nd.title)}" autocomplete="off" data-lpignore="true" data-1p-ignore data-bwignore="true" />
                        <button class="btn btn-primary btn-sm" data-save-node="${escapeHtml(nd.id)}" type="button">Save</button>
                        <button class="btn btn-secondary btn-sm" data-cancel-node type="button">Cancel</button>
                      </div>`
                   : `<div style="padding:6px 10px; background:rgba(0,0,0,0.22); border-radius:8px;">
                        <div class="row-between">
                          <span style="font-size:0.86rem; font-weight:600;">${nIdx + 1}. ${escapeHtml(nd.title)}</span>
                          <div class="row-gap">
                            <button class="btn btn-ghost btn-sm" data-up-node="${escapeHtml(nd.id)}" ${nIdx === 0 ? "disabled" : ""} type="button" title="Move Up">▲</button>
                            <button class="btn btn-ghost btn-sm" data-down-node="${escapeHtml(nd.id)}" ${nIdx === topicNodes.length - 1 ? "disabled" : ""} type="button" title="Move Down">▼</button>
                            <button class="btn btn-ghost btn-sm" data-edit-node="${escapeHtml(nd.id)}" type="button" title="Rename Module">✏️</button>
                            <button class="btn btn-ghost btn-sm" data-del-node="${escapeHtml(nd.id)}" type="button" title="Delete Module">🗑</button>
                          </div>
                        </div>
                        ${stepsHtml}
                      </div>`;
               }).join("")}
             </div>
           </details>`
        : "";

      return `
        <div class="preview-box" style="margin:8px 0;">
          <div class="row-between">
            ${headerHtml}
            <div class="row-gap">
              <button class="btn btn-ghost btn-sm" data-up-topic="${escapeHtml(tp.id)}" ${tIdx === 0 ? "disabled" : ""} type="button" title="Move Chapter Up">▲</button>
              <button class="btn btn-ghost btn-sm" data-down-topic="${escapeHtml(tp.id)}" ${tIdx === topics.length - 1 ? "disabled" : ""} type="button" title="Move Chapter Down">▼</button>
              <button class="btn btn-secondary btn-sm" data-edit-topic="${escapeHtml(tp.id)}" type="button">✏️ Rename</button>
              ${moveHtml}
              <button class="btn btn-danger btn-sm" data-del-topic="${escapeHtml(tp.id)}" type="button">🗑</button>
            </div>
          </div>
          ${nodesHtml}
        </div>
      `;
    }).join("");

    body.querySelectorAll("[data-edit-topic]").forEach((btn) => {
      btn.addEventListener("click", () => { editingTopicId = btn.dataset.editTopic; openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-cancel-topic]").forEach((btn) => {
      btn.addEventListener("click", () => { editingTopicId = null; openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-save-topic]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.dataset.saveTopic;
        const newT = body.querySelector(`[data-rename-title="${CSS.escape(tid)}"]`)?.value || "";
        const newD = body.querySelector(`[data-rename-desc="${CSS.escape(tid)}"]`)?.value || "";
        store.renameTopic(courseId, tid, newT, newD);
        editingTopicId = null;
        openManageChaptersModal(courseId);
      });
    });
    body.querySelectorAll("[data-up-topic]").forEach((btn) => {
      btn.addEventListener("click", () => { store.moveTopicOrder(courseId, btn.dataset.upTopic, -1); openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-down-topic]").forEach((btn) => {
      btn.addEventListener("click", () => { store.moveTopicOrder(courseId, btn.dataset.downTopic, 1); openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-edit-node]").forEach((btn) => {
      btn.addEventListener("click", () => { editingNodeId = btn.dataset.editNode; openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-cancel-node]").forEach((btn) => {
      btn.addEventListener("click", () => { editingNodeId = null; openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-save-node]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nid = btn.dataset.saveNode;
        const val = body.querySelector(`[data-node-title-inp="${CSS.escape(nid)}"]`)?.value || "";
        store.renamePathNode(courseId, nid, val);
        editingNodeId = null;
        openManageChaptersModal(courseId);
      });
    });
    body.querySelectorAll("[data-up-node]").forEach((btn) => {
      btn.addEventListener("click", () => { store.movePathNodeOrder(courseId, btn.dataset.upNode, -1); openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-down-node]").forEach((btn) => {
      btn.addEventListener("click", () => { store.movePathNodeOrder(courseId, btn.dataset.downNode, 1); openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-edit-step]").forEach((btn) => {
      btn.addEventListener("click", () => { editingStepKey = btn.dataset.editStep; openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-cancel-step]").forEach((btn) => {
      btn.addEventListener("click", () => { editingStepKey = null; openManageChaptersModal(courseId); });
    });
    body.querySelectorAll("[data-save-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const skey = btn.dataset.saveStep;
        const [nid, idxStr] = skey.split(":");
        const val = body.querySelector(`[data-step-inp="${CSS.escape(skey)}"]`)?.value || "";
        store.renameLessonStep(courseId, nid, Number(idxStr), val);
        editingStepKey = null;
        openManageChaptersModal(courseId);
      });
    });
    body.querySelectorAll("[data-del-node]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (confirm("Delete this Learning Path module?")) {
          store.deletePathNode(courseId, btn.dataset.delNode);
          openManageChaptersModal(courseId);
        }
      });
    });
    body.querySelectorAll("[data-del-topic]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.dataset.delTopic;
        if (confirm("Remove this chapter and all its nodes, flashcards, formulas & exam questions?")) {
          store.removeTopicFromCourse(courseId, tid);
          openManageChaptersModal(courseId);
        }
      });
    });
    body.querySelectorAll("[data-move-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.dataset.moveBtn;
        const sel = body.querySelector(`[data-move-select="${CSS.escape(tid)}"]`);
        if (sel?.value) {
          store.moveTopicToCourse(courseId, tid, sel.value);
          openManageChaptersModal(courseId);
        }
      });
    });
  }

  resetBox.innerHTML = `
    <div style="font-size:0.88rem; margin-bottom:8px;"><strong>🔄 Reset Progress for This Course</strong> <span class="muted">(keeps content &amp; rarity tags)</span></div>
    <div class="row-gap">
      <button class="btn btn-secondary btn-sm" data-reset-scope="path" type="button">Reset Learning Path</button>
      <button class="btn btn-secondary btn-sm" data-reset-scope="cards" type="button">Reset Karteikarten</button>
      <button class="btn btn-secondary btn-sm" data-reset-scope="exam" type="button">Reset Quiz &amp; Exam Stats</button>
      <button class="btn btn-danger btn-sm" data-reset-scope="all" type="button">Reset All Course Progress</button>
    </div>
  `;
  resetBox.querySelectorAll("[data-reset-scope]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const scope = btn.dataset.resetScope;
      if (confirm(`Reset ${scope === "all" ? "ALL progress" : scope + " progress"} for "${c.course.title}"?`)) {
        store.resetCourseProgress(courseId, scope);
        closeModal("manage-chapters-modal");
      }
    });
  });

  openModal("manage-chapters-modal");
}

async function loadDemoCourse() {
  const res = await fetch("./sample-course.json");
  const json = await res.json();
  const parsed = parseAndValidateCourseJson(JSON.stringify(json));
  const { mergedCourse } = mergeCourseChunk(store.courses[parsed.course.id], parsed);
  store.upsertCourse(mergedCourse);
}

function openModal(id) {
  document.getElementById(id)?.classList.remove("hidden");
  if (id === "sync-modal") refreshSyncModal();
  if (id === "import-modal") {
    refreshStudioCourses();
    loadAiSettingsIntoForm();
  }
}

function closeModal(id) {
  document.getElementById(id)?.classList.add("hidden");
}

function refreshStudioCourses(selectCourseId = null) {
  const sel = document.getElementById("studio-target-course");
  const titleInp = document.getElementById("studio-new-title");
  if (!sel || !titleInp) return;
  const prev = selectCourseId || sel.value || "__new__";
  const courses = Object.values(store.courses);
  sel.innerHTML = `<option value="__new__">+ New Course</option>` +
    courses.map((c) => `<option value="${c.course.id}">Merge into: ${c.course.title}</option>`).join("");
  if (prev !== "__new__" && store.courses[prev]) sel.value = prev;
  titleInp.classList.toggle("hidden", sel.value !== "__new__");
}

function loadAiSettingsIntoForm() {
  const cfg = getSavedAiConfig();
  const provEl = document.getElementById("ai-provider");
  const keyEl = document.getElementById("ai-api-key");
  const modEl = document.getElementById("ai-model");
  const urlEl = document.getElementById("ai-base-url");
  const urlWrap = document.getElementById("ai-baseurl-wrap");
  const detectBtn = document.getElementById("ai-detect-models-btn");
  if (!provEl) return;

  provEl.value = cfg.provider || "gemini";
  if (keyEl) keyEl.value = cfg.apiKey || "";
  if (modEl) modEl.value = cfg.model || AI_PRESETS[provEl.value]?.defaultModel || "";
  if (urlEl) urlEl.value = cfg.baseUrl || AI_PRESETS[provEl.value]?.baseUrl || "";
  if (urlWrap) urlWrap.classList.toggle("hidden", provEl.value === "gemini");
  if (detectBtn) detectBtn.classList.toggle("hidden", provEl.value !== "gemini");
}

function readAndSaveAiSettings() {
  const provider = document.getElementById("ai-provider")?.value || "gemini";
  const apiKey = document.getElementById("ai-api-key")?.value.trim() || "";
  const model = document.getElementById("ai-model")?.value.trim() || AI_PRESETS[provider]?.defaultModel;
  const baseUrl = document.getElementById("ai-base-url")?.value.trim() || AI_PRESETS[provider]?.baseUrl;
  const cfg = { provider, apiKey, model, baseUrl };
  saveAiConfig(cfg);
  return cfg;
}

function renderStudioChunkUi() {
  const box = document.getElementById("studio-chunks-box");
  if (!box) return;
  if (!studioChunks.length) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  const cur = studioChunks[studioChunkIdx];
  const labelEl = document.getElementById("studio-chunk-label");
  if (labelEl) labelEl.textContent = `Chapter ${studioChunkIdx + 1} / ${studioChunks.length}: ${cur.title}`;

  const sel = document.getElementById("studio-chunk-select");
  if (sel) {
    sel.innerHTML = studioChunks.map((ch, idx) => {
      const mark = studioCopiedSet.has(idx) ? "✓ " : "";
      const tok = Math.round(ch.text.length / 4).toLocaleString();
      return `<option value="${idx}" ${idx === studioChunkIdx ? "selected" : ""}>${mark}${idx + 1}. ${ch.title} (${ch.text.length.toLocaleString()} chars · ~${tok} tok)</option>`;
    }).join("");
  }

  const prevEl = document.getElementById("studio-chunk-preview");
  if (prevEl) {
    const snippet = cur.text.slice(0, 180).replace(/\s+/g, " ");
    const tok = Math.round(cur.text.length / 4).toLocaleString();
    prevEl.textContent = `"${snippet}..." (${cur.text.length.toLocaleString()} chars · ~${tok} tokens)`;
  }
}

function rebuildStudioChunks() {
  const raw = document.getElementById("studio-raw-text")?.value || "";
  const splitMode = document.getElementById("studio-split-mode")?.value || "auto";
  const maxChars = Number(document.getElementById("studio-max-chars")?.value || 25000);
  const manualBox = document.getElementById("studio-manual-box");
  if (manualBox) manualBox.classList.toggle("hidden", splitMode !== "manual");

  if (splitMode === "manual") {
    const spec = document.getElementById("studio-manual-ranges")?.value || "";
    studioChunks = sliceByManualRanges(raw, spec, maxChars);
  } else {
    studioChunks = sliceScriptSmart(raw, splitMode, maxChars);
  }
  studioChunkIdx = 0;
  studioCopiedSet = new Set();
  renderStudioChunkUi();
}

async function runDirectAiGeneration(indicesToRun) {
  const errBox = document.getElementById("studio-error-box");
  const logBox = document.getElementById("studio-ai-log");
  const oneBtn = document.getElementById("studio-ai-one-btn");
  const allBtn = document.getElementById("studio-ai-all-btn");
  const stopBtn = document.getElementById("studio-ai-stop-btn");
  errBox?.classList.add("hidden");

  const cfg = readAndSaveAiSettings();
  if (cfg.provider !== "ollama" && !cfg.apiKey) {
    document.getElementById("studio-ai-details")?.setAttribute("open", "true");
    if (errBox) {
      errBox.textContent = "Please enter your AI API key in 'Auto-Generate API Settings' above.";
      errBox.classList.remove("hidden");
    }
    return;
  }

  aiAbortController = new AbortController();
  if (oneBtn) oneBtn.disabled = true;
  if (allBtn) allBtn.disabled = true;
  stopBtn?.classList.remove("hidden");
  if (logBox) {
    logBox.classList.remove("hidden");
    logBox.innerHTML = "";
  }

  const appendLog = (msg) => {
    if (!logBox) return;
    const div = document.createElement("div");
    div.textContent = msg;
    logBox.appendChild(div);
    logBox.scrollTop = logBox.scrollHeight;
  };

  let targetVal = document.getElementById("studio-target-course")?.value || "__new__";
  let targetCourseId = targetVal === "__new__" ? null : targetVal;
  const newTitle = document.getElementById("studio-new-title")?.value.trim() || "Mein Kurs";
  const mode = document.getElementById("studio-mode")?.value || "full";
  const depth = document.getElementById("studio-depth")?.value || "deep";

  try {
    for (const idx of indicesToRun) {
      if (aiAbortController.signal.aborted) break;
      studioChunkIdx = idx;
      renderStudioChunkUi();

      const cur = studioChunks[idx];
      appendLog(`⏳ Generating ${idx + 1}/${studioChunks.length}: ${cur.title}...`);

      const existingCourse = targetCourseId ? store.courses[targetCourseId] : null;
      const prompt = buildChunkPrompt({
        existingCourse,
        newTitle,
        mode,
        depth,
        chunkIndex: idx,
        totalChunks: studioChunks.length,
        chunkTitle: cur.title,
        chunkText: cur.text
      });

      const rawOutput = await generateCourseJsonWithRetry(
        { ...cfg, prompt, signal: aiAbortController.signal },
        (statusMsg) => appendLog(statusMsg)
      );

      const parsed = parseAndValidateCourseJson(rawOutput);
      const res = mergeCourseChunk(store.courses[parsed.course.id], parsed);
      store.upsertCourse(res.mergedCourse);

      targetCourseId = res.mergedCourse.course.id;
      refreshStudioCourses(targetCourseId);
      studioCopiedSet.add(idx);
      renderStudioChunkUi();

      const s = res.summary;
      appendLog(
        `✅ Merged "${cur.title}" (+${s.learningPath.added} nodes, +${s.flashcards.added} cards, +${s.formulas.added} formulas, +${s.examQuestions.added} Qs)`
      );

      if (indicesToRun.length > 1 && idx !== indicesToRun[indicesToRun.length - 1]) {
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  } catch (err) {
    if (err.name === "AbortError") {
      appendLog("⏹ Stopped by user.");
    } else if (errBox) {
      errBox.textContent = err.message || String(err);
      errBox.classList.remove("hidden");
    }
  } finally {
    aiAbortController = null;
    if (oneBtn) oneBtn.disabled = false;
    if (allBtn) allBtn.disabled = false;
    stopBtn?.classList.add("hidden");
  }
}

function refreshSyncModal() {
  const lang = store.progress.lang;
  const { user, isAuthChecked, diag } = getSyncStatus();
  const banner = document.getElementById("sync-status-banner");
  const diagBox = document.getElementById("sync-diag-box");
  const authForm = document.getElementById("sync-auth-form");
  const connected = document.getElementById("sync-connected-actions");
  const cfgInput = document.getElementById("sync-config-input");
  const alertBox = document.getElementById("sync-alert-box");
  const successBox = document.getElementById("sync-success-box");

  if (alertBox) alertBox.classList.add("hidden");
  if (successBox) successBox.classList.add("hidden");

  const existingCfg = getSavedFirebaseConfig();
  if (existingCfg && cfgInput && !cfgInput.value) cfgInput.value = JSON.stringify(existingCfg, null, 2);

  const localCount = Object.keys(store.courses).length;
  const cloudCount = diag?.cloudCourseIds?.length || 0;
  const lastTime = diag?.lastSyncAt ? new Date(diag.lastSyncAt).toLocaleTimeString() : "—";

  if (user) {
    banner.textContent = t(lang, "syncConnected", { email: user.email });
    if (diagBox) {
      diagBox.innerHTML = `Local courses: <strong>${localCount}</strong> · Cloud courses: <strong>${cloudCount}</strong> · Last sync: ${lastTime}` +
        (diag?.lastError ? `<div class="error-box mt-1">${escapeHtml(diag.lastError)}</div>` : "");
    }
    authForm.classList.add("hidden");
    connected.classList.remove("hidden");
  } else {
    banner.textContent = isAuthChecked ? t(lang, "syncOffline") : "Connecting to Firebase...";
    if (diagBox) {
      diagBox.innerHTML = `Local courses: ${localCount}` +
        (diag?.lastError ? `<div class="error-box mt-1">${escapeHtml(diag.lastError)}</div>` : "");
    }
    authForm.classList.remove("hidden");
    connected.classList.add("hidden");
  }
}

function switchImportTab(which) {
  const isStudio = which === "studio";
  document.getElementById("imp-tab-studio")?.classList.toggle("active", isStudio);
  document.getElementById("imp-tab-json")?.classList.toggle("active", !isStudio);
  document.getElementById("imp-panel-studio")?.classList.toggle("hidden", !isStudio);
  document.getElementById("imp-panel-json")?.classList.toggle("hidden", isStudio);
}

function wireEvents() {
  document.getElementById("nav-home-btn")?.addEventListener("click", () => {
    store.ui.view = "landing";
    renderApp();
  });
  document.getElementById("nav-courses-btn")?.addEventListener("click", () => {
    store.ui.view = "landing";
    renderApp();
  });
  document.getElementById("nav-stats-btn")?.addEventListener("click", () => {
    store.ui.view = "stats";
    renderApp();
  });
  document.getElementById("nav-relic-btn")?.addEventListener("click", () => {
    store.ui.view = "stats";
    renderApp();
  });
  document.getElementById("nav-import-btn")?.addEventListener("click", () => openModal("import-modal"));
  document.getElementById("nav-sync-btn")?.addEventListener("click", () => openModal("sync-modal"));
  document.getElementById("lang-toggle-btn")?.addEventListener("click", () => {
    store.setLanguage(store.progress.lang === "en" ? "de" : "en");
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  // Customize Course Modal events
  document.querySelectorAll("#cust-emoji-row .emoji-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("cust-icon").value = btn.textContent;
    });
  });
  document.querySelectorAll("#cust-swatches .swatch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("cust-color").value = btn.dataset.swatch;
      document.querySelectorAll("#cust-swatches .swatch-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
    });
  });
  document.getElementById("cust-color")?.addEventListener("input", () => {
    document.querySelectorAll("#cust-swatches .swatch-btn").forEach((b) => b.classList.remove("active"));
  });
  document.getElementById("cust-save-btn")?.addEventListener("click", () => {
    const cid = document.getElementById("cust-course-id").value;
    store.updateCourseMeta(cid, {
      title: document.getElementById("cust-title").value.trim(),
      subtitle: document.getElementById("cust-subtitle").value.trim(),
      icon: document.getElementById("cust-icon").value.trim() || "📘",
      accentColor: document.getElementById("cust-color").value,
      theme: document.getElementById("cust-theme").value
    });
    closeModal("customize-course-modal");
  });

  // Script Studio events
  document.getElementById("imp-tab-studio")?.addEventListener("click", () => switchImportTab("studio"));
  document.getElementById("imp-tab-json")?.addEventListener("click", () => switchImportTab("json"));

  document.getElementById("studio-target-course")?.addEventListener("change", (e) => {
    document.getElementById("studio-new-title")?.classList.toggle("hidden", e.target.value !== "__new__");
  });

  document.getElementById("ai-key-toggle-btn")?.addEventListener("click", () => {
    document.getElementById("ai-api-key")?.classList.toggle("masked-input");
  });

  document.getElementById("studio-file-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const status = document.getElementById("studio-file-status");
    const errBox = document.getElementById("studio-error-box");
    errBox?.classList.add("hidden");
    if (status) status.textContent = "Reading file...";
    try {
      const text = await extractTextFromFile(file);
      const rawEl = document.getElementById("studio-raw-text");
      if (rawEl) rawEl.value = text;
      const titleInp = document.getElementById("studio-new-title");
      if (titleInp && !titleInp.value) titleInp.value = file.name.replace(/\.[^.]+$/, "");
      rebuildStudioChunks();
      if (status) status.textContent = `Loaded ${file.name} (${studioChunks.length} chapter(s))`;
    } catch (err) {
      if (status) status.textContent = "";
      if (errBox) {
        errBox.textContent = `Could not read file: ${err.message}`;
        errBox.classList.remove("hidden");
      }
    }
  });

  document.getElementById("studio-raw-text")?.addEventListener("input", rebuildStudioChunks);
  document.getElementById("studio-split-mode")?.addEventListener("change", rebuildStudioChunks);
  document.getElementById("studio-max-chars")?.addEventListener("change", rebuildStudioChunks);
  document.getElementById("studio-manual-ranges")?.addEventListener("input", rebuildStudioChunks);
  document.getElementById("studio-prefill-manual-btn")?.addEventListener("click", () => {
    const raw = document.getElementById("studio-raw-text")?.value || "";
    const rangesEl = document.getElementById("studio-manual-ranges");
    if (rangesEl && raw) {
      rangesEl.value = extractDetectedPageRangesText(raw);
      rebuildStudioChunks();
    }
  });

  document.getElementById("studio-chunk-select")?.addEventListener("change", (e) => {
    studioChunkIdx = Number(e.target.value);
    renderStudioChunkUi();
  });
  document.getElementById("studio-prev-chunk")?.addEventListener("click", () => {
    if (studioChunkIdx > 0) { studioChunkIdx -= 1; renderStudioChunkUi(); }
  });
  document.getElementById("studio-next-chunk")?.addEventListener("click", () => {
    if (studioChunkIdx < studioChunks.length - 1) { studioChunkIdx += 1; renderStudioChunkUi(); }
  });

  document.getElementById("ai-provider")?.addEventListener("change", (e) => {
    const p = e.target.value;
    const preset = AI_PRESETS[p] || AI_PRESETS.gemini;
    const modEl = document.getElementById("ai-model");
    const urlEl = document.getElementById("ai-base-url");
    if (modEl) modEl.value = preset.defaultModel;
    if (urlEl) urlEl.value = preset.baseUrl;
    document.getElementById("ai-baseurl-wrap")?.classList.toggle("hidden", p === "gemini");
    document.getElementById("ai-detect-models-btn")?.classList.toggle("hidden", p !== "gemini");
    document.getElementById("ai-model-picker")?.classList.add("hidden");
    readAndSaveAiSettings();
  });

  ["ai-api-key", "ai-model", "ai-base-url"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", readAndSaveAiSettings);
  });

  document.getElementById("ai-detect-models-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const errBox = document.getElementById("studio-error-box");
    const picker = document.getElementById("ai-model-picker");
    errBox?.classList.add("hidden");
    btn.disabled = true;
    btn.textContent = "...";
    try {
      const apiKey = document.getElementById("ai-api-key")?.value.trim() || "";
      const models = await listGeminiModels(apiKey);
      if (!models.length) throw new Error("No text models found for this key.");
      if (picker) {
        picker.innerHTML = models.map((m) => `<option value="${m}">${m}</option>`).join("");
        picker.classList.remove("hidden");
        document.getElementById("ai-model").value = models[0];
        readAndSaveAiSettings();
      }
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "🔍 Detect";
    }
  });

  document.getElementById("ai-model-picker")?.addEventListener("change", (e) => {
    document.getElementById("ai-model").value = e.target.value;
    readAndSaveAiSettings();
  });

  document.getElementById("studio-ai-one-btn")?.addEventListener("click", () => {
    if (!studioChunks.length) return;
    runDirectAiGeneration([studioChunkIdx]);
  });

  document.getElementById("studio-ai-all-btn")?.addEventListener("click", () => {
    if (!studioChunks.length) return;
    const remaining = studioChunks
      .map((_, i) => i)
      .filter((i) => !studioCopiedSet.has(i));
    runDirectAiGeneration(remaining.length ? remaining : studioChunks.map((_, i) => i));
  });

  document.getElementById("studio-ai-stop-btn")?.addEventListener("click", () => {
    aiAbortController?.abort();
  });

  document.getElementById("studio-copy-prompt-btn")?.addEventListener("click", async () => {
    if (!studioChunks.length) return;
    const targetVal = document.getElementById("studio-target-course")?.value || "__new__";
    const existingCourse = targetVal === "__new__" ? null : store.courses[targetVal];
    const newTitle = document.getElementById("studio-new-title")?.value.trim() || "Mein Kurs";
    const mode = document.getElementById("studio-mode")?.value || "full";
    const depth = document.getElementById("studio-depth")?.value || "deep";
    const cur = studioChunks[studioChunkIdx];

    const prompt = buildChunkPrompt({
      existingCourse,
      newTitle,
      mode,
      depth,
      chunkIndex: studioChunkIdx,
      totalChunks: studioChunks.length,
      chunkTitle: cur.title,
      chunkText: cur.text
    });
    await navigator.clipboard.writeText(prompt);
    studioCopiedSet.add(studioChunkIdx);
    renderStudioChunkUi();

    const btn = document.getElementById("studio-copy-prompt-btn");
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = "✓ Copied!";
      setTimeout(() => { btn.textContent = orig; }, 1800);
    }
  });

  document.getElementById("studio-goto-paste-btn")?.addEventListener("click", () => {
    switchImportTab("json");
    document.getElementById("import-textarea")?.focus();
  });

  // Paste / Merge JSON Modal
  const textarea = document.getElementById("import-textarea");
  const previewBox = document.getElementById("import-preview-box");
  const errBox = document.getElementById("import-error-box");
  const applyBtn = document.getElementById("apply-import-btn");

  document.getElementById("import-file-input")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (file && textarea) textarea.value = await file.text();
  });

  document.getElementById("import-sample-btn")?.addEventListener("click", async () => {
    await loadDemoCourse();
    closeModal("import-modal");
  });

  document.getElementById("preview-merge-btn")?.addEventListener("click", () => {
    errBox?.classList.add("hidden");
    previewBox?.classList.add("hidden");
    applyBtn?.classList.add("hidden");
    try {
      const parsed = parseAndValidateCourseJson(textarea?.value || "");
      const res = mergeCourseChunk(store.courses[parsed.course.id], parsed);
      pendingMerge = res.mergedCourse;
      const lang = store.progress.lang;
      const s = res.summary;
      previewBox.innerHTML = `
        <strong>${res.isNew ? t(lang, "mergeResultNew") : t(lang, "mergeResultUpdate")}</strong> ${res.mergedCourse.course.title} (<code>${res.mergedCourse.course.id}</code>)<br/>
        Topics: +${s.topics.added} / ↻${s.topics.updated} ·
        Path Nodes: +${s.learningPath.added} / ↻${s.learningPath.updated} ·
        Flashcards: +${s.flashcards.added} / ↻${s.flashcards.updated} ·
        Formulas: +${s.formulas.added} / ↻${s.formulas.updated} ·
        Exam Qs: +${s.examQuestions.added} / ↻${s.examQuestions.updated}
      `;
      previewBox.classList.remove("hidden");
      applyBtn.classList.remove("hidden");
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove("hidden");
    }
  });

  applyBtn?.addEventListener("click", () => {
    if (!pendingMerge) return;
    store.upsertCourse(pendingMerge);
    pendingMerge = null;
    if (textarea) textarea.value = "";
    previewBox?.classList.add("hidden");
    applyBtn.classList.add("hidden");
    refreshStudioCourses();
    closeModal("import-modal");
  });

  // Sync Modal (Inline Alert Box above inputs)
  const runSyncAction = async (btn, busyLabel, fn, successMsg = null) => {
    const alertBox = document.getElementById("sync-alert-box");
    const successBox = document.getElementById("sync-feedback-box");
    if (alertBox) alertBox.classList.add("hidden");
    if (successBox) successBox.classList.add("hidden");

    const orig = btn ? btn.textContent : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = busyLabel;
    }
    try {
      await fn();
      refreshSyncModal();
      updateSyncBadge();
      if (successMsg && successBox) {
        successBox.textContent = successMsg;
        successBox.classList.remove("hidden");
      }
    } catch (err) {
      console.warn("Sync action warning:", err);
      if (alertBox) {
        alertBox.textContent = err.message || String(err);
        alertBox.classList.remove("hidden");
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  };

  const submitSignIn = (btn) => {
    const email = document.getElementById("sync-email")?.value.trim() || "";
    const pw = document.getElementById("sync-password")?.value || "";
    runSyncAction(btn, "Signing in...", () => signInEmail(email, pw));
  };

  const submitSignUp = (btn) => {
    const email = document.getElementById("sync-email")?.value.trim() || "";
    const pw = document.getElementById("sync-password")?.value || "";
    runSyncAction(btn, "Creating...", () => signUpEmail(email, pw));
  };

  document.getElementById("sync-signin-btn")?.addEventListener("click", (e) => submitSignIn(e.currentTarget));
  document.getElementById("sync-signup-btn")?.addEventListener("click", (e) => submitSignUp(e.currentTarget));

  ["sync-email", "sync-password"].forEach((id) => {
    document.getElementById(id)?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        submitSignIn(document.getElementById("sync-signin-btn"));
      }
    });
  });

  document.getElementById("sync-signout-btn")?.addEventListener("click", (e) => {
    runSyncAction(e.currentTarget, "Signing out...", signOutUser);
  });

  document.getElementById("sync-now-btn")?.addEventListener("click", (e) => {
    runSyncAction(e.currentTarget, "Syncing...", async () => {
      const res = await store.forcePushAll();
      const successBox = document.getElementById("sync-feedback-box");
      if (successBox) {
        successBox.textContent = `✓ Synced ${res.localCount} course(s) & all progress with cloud.`;
        successBox.classList.remove("hidden");
      }
    });
  });

  document.getElementById("save-firebase-config-btn")?.addEventListener("click", (e) => {
    runSyncAction(e.currentTarget, "Connecting...", async () => {
      const cfg = parseLooseFirebaseConfig(document.getElementById("sync-config-input")?.value || "");
      saveFirebaseConfig(cfg);
      await initFirebaseSync();
    }, "✓ Firebase config saved & connected.");
  });

  setInterval(() => {
    if (!document.hidden && store.ui.view === "course") {
      store.logStudyMinute(store.ui.tab);
    }
  }, 60 * 1000);
}

async function bootstrap() {
  wireEvents();
  store.subscribe((_, reason) => {
    if (reason === "xp") {
      updateRelicHud(store.lastXpEvent);
      return;
    }
    if (reason === "course-content" && store.ui.view === "course") {
      updateSyncBadge();
      return;
    }
    if (reason === "cloud" && store.ui.view === "course") {
      updateSyncBadge();
      updateRelicHud(null);
      return;
    }
    renderApp();
  });
  try {
    await store.initCloud(() => {
      updateSyncBadge();
      if (!document.getElementById("sync-modal")?.classList.contains("hidden")) {
        refreshSyncModal();
      }
    });
  } catch (err) {
    console.warn("Cloud init warning, continuing locally:", err);
  }
  renderApp();
}

bootstrap();
