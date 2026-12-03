import { store } from "./store.js";
import { t } from "./i18n.js";
import { parseAndValidateCourseJson, mergeCourseChunk } from "./merger.js";
import { escapeHtml } from "./render.js";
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
  const { user, diag } = getSyncStatus();
  const dot = document.getElementById("sync-dot");
  const label = document.getElementById("sync-label");
  if (user) {
    dot.className = diag.lastError ? "sync-dot offline" : "sync-dot online";
    label.textContent = user.email.split("@")[0];
  } else {
    dot.className = "sync-dot offline";
    label.textContent = "Local";
  }
}

function renderApp() {
  applyStaticI18n();
  updateSyncBadge();
  const lang = store.progress.lang;

  if (store.ui.view === "stats") {
    renderStatsView(root, store);
    return;
  }

  if (store.ui.view === "course" && store.courses[store.ui.courseId]) {
    const courseObj = store.courses[store.ui.courseId];
    const tab = store.ui.tab;
    root.innerHTML = `
      <div class="course-header">
        <div class="row-between">
          <div class="row-gap">
            <button class="btn btn-secondary btn-sm" id="back-hub-btn">${t(lang, "backToHub")}</button>
            <h2 style="margin:0;">${courseObj.course.icon || "📘"} ${escapeHtml(courseObj.course.title)}</h2>
          </div>
          <div class="row-gap">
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
    root.querySelector("#manage-chapters-btn").addEventListener("click", () => {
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

  renderLanding(root, store, {
    onLoadDemo: loadDemoCourse,
    onOpenImport: () => openModal("import-modal"),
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

function openManageChaptersModal(courseId) {
  const c = store.courses[courseId];
  if (!c) return;
  document.getElementById("manage-chapters-title").textContent = `⚙️ Chapters in "${c.course.title}"`;
  const body = document.getElementById("manage-chapters-body");
  const otherCourses = Object.values(store.courses).filter((x) => x.course.id !== courseId);
  const topics = [...(c.topics || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

  if (!topics.length) {
    body.innerHTML = `<p class="muted">No chapters in this course yet.</p>`;
  } else {
    body.innerHTML = topics.map((tp) => {
      const nCount = (c.learningPath || []).filter((x) => x.topicId === tp.id).length;
      const cCount = (c.flashcards || []).filter((x) => x.topicId === tp.id).length;
      const fCount = (c.formulas || []).filter((x) => x.topicId === tp.id).length;
      const eCount = (c.examQuestions || []).filter((x) => x.topicId === tp.id).length;

      const moveHtml = otherCourses.length
        ? `<div class="row-gap" style="flex-wrap:nowrap;">
             <select class="btn-sm" data-move-select="${escapeHtml(tp.id)}" style="width:auto; max-width:190px; padding:6px 8px;">
               ${otherCourses.map((oc) => `<option value="${escapeHtml(oc.course.id)}">${escapeHtml(oc.course.title)}</option>`).join("")}
             </select>
             <button class="btn btn-secondary btn-sm" data-move-btn="${escapeHtml(tp.id)}" type="button">Move →</button>
           </div>`
        : "";

      return `
        <div class="preview-box" style="margin:8px 0;">
          <div class="row-between">
            <div>
              <strong>${escapeHtml(tp.title)}</strong>
              <div class="muted" style="font-size:0.8rem;">
                ${nCount} path nodes · ${cCount} cards · ${fCount} formulas · ${eCount} exam Qs
              </div>
            </div>
            <div class="row-gap">
              ${moveHtml}
              <button class="btn btn-danger btn-sm" data-del-topic="${escapeHtml(tp.id)}" type="button">🗑 Remove</button>
            </div>
          </div>
        </div>
      `;
    }).join("");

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
        const targetId = sel?.value;
        if (targetId) {
          store.moveTopicToCourse(courseId, tid, targetId);
          openManageChaptersModal(courseId);
        }
      });
    });
  }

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
  if (id === "sync-modal") {
    const emailEl = document.getElementById("sync-email");
    const pwEl = document.getElementById("sync-password");
    if (emailEl) emailEl.disabled = true;
    if (pwEl) pwEl.disabled = true;
  }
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
  const { user, diag } = getSyncStatus();
  const banner = document.getElementById("sync-status-banner");
  const diagBox = document.getElementById("sync-diag-box");
  const authForm = document.getElementById("sync-auth-form");
  const connected = document.getElementById("sync-connected-actions");
  const cfgInput = document.getElementById("sync-config-input");
  const emailEl = document.getElementById("sync-email");
  const pwEl = document.getElementById("sync-password");
  const modalVisible = !document.getElementById("sync-modal")?.classList.contains("hidden");

  const existingCfg = getSavedFirebaseConfig();
  if (existingCfg && cfgInput && !cfgInput.value) cfgInput.value = JSON.stringify(existingCfg, null, 2);

  const localCount = Object.keys(store.courses).length;
  const cloudCount = diag.cloudCourseIds.length;
  const lastTime = diag.lastSyncAt ? new Date(diag.lastSyncAt).toLocaleTimeString() : "—";

  if (emailEl) emailEl.disabled = !modalVisible || !!user;
  if (pwEl) pwEl.disabled = !modalVisible || !!user;

  if (user) {
    banner.textContent = t(lang, "syncConnected", { email: user.email });
    if (diagBox) {
      diagBox.innerHTML = `Local courses: <strong>${localCount}</strong> · Cloud courses: <strong>${cloudCount}</strong> · Last sync: ${lastTime}` +
        (diag.lastError ? `<div class="error-box mt-1">${diag.lastError}</div>` : "");
    }
    authForm.classList.add("hidden");
    connected.classList.remove("hidden");
  } else {
    banner.textContent = t(lang, "syncOffline");
    if (diagBox) {
      diagBox.innerHTML = `Local courses: ${localCount}` +
        (diag.lastError ? `<div class="error-box mt-1">${diag.lastError}</div>` : "");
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
  document.getElementById("nav-import-btn")?.addEventListener("click", () => openModal("import-modal"));
  document.getElementById("nav-sync-btn")?.addEventListener("click", () => openModal("sync-modal"));
  document.getElementById("lang-toggle-btn")?.addEventListener("click", () => {
    store.setLanguage(store.progress.lang === "en" ? "de" : "en");
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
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

  // Direct AI Settings events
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

  // Sync Modal
  const syncErr = document.getElementById("sync-error-box");
  const syncFb = document.getElementById("sync-feedback-box");
  const runSyncAction = async (btn, busyLabel, fn, successMsg = null) => {
    syncErr?.classList.add("hidden");
    syncFb?.classList.add("hidden");
    const orig = btn ? btn.textContent : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = busyLabel;
    }
    try {
      await fn();
      refreshSyncModal();
      updateSyncBadge();
      if (successMsg && syncFb) {
        syncFb.textContent = successMsg;
        syncFb.classList.remove("hidden");
      }
    } catch (err) {
      if (syncErr) {
        syncErr.textContent = err.message || String(err);
        syncErr.classList.remove("hidden");
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  };

  document.getElementById("sync-signin-btn")?.addEventListener("click", (e) => {
    const email = document.getElementById("sync-email")?.value.trim() || "";
    const pw = document.getElementById("sync-password")?.value || "";
    runSyncAction(e.currentTarget, "Signing in...", () => signInEmail(email, pw));
  });
  document.getElementById("sync-signup-btn")?.addEventListener("click", (e) => {
    const email = document.getElementById("sync-email")?.value.trim() || "";
    const pw = document.getElementById("sync-password")?.value || "";
    runSyncAction(e.currentTarget, "Creating...", () => signUpEmail(email, pw));
  });
  document.getElementById("sync-signout-btn")?.addEventListener("click", (e) => {
    runSyncAction(e.currentTarget, "Signing out...", signOutUser);
  });
  document.getElementById("sync-now-btn")?.addEventListener("click", (e) => {
    runSyncAction(e.currentTarget, "Syncing...", async () => {
      const res = await store.forcePushAll();
      if (syncFb) {
        syncFb.textContent = `✓ Synced ${res.localCount} course(s) & all progress with cloud.`;
        syncFb.classList.remove("hidden");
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
    if (reason === "cloud" && store.ui.view === "course") {
      updateSyncBadge();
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
    console.warn("Cloud init failed, continuing locally:", err);
  }
  renderApp();
}

bootstrap();
