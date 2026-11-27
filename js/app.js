import { store } from "./store.js";
import { DICT, t } from "./i18n.js";
import { parseAndValidateCourseJson, mergeCourseChunk } from "./merger.js";
import {
  getSyncStatus,
  getSavedFirebaseConfig,
  saveFirebaseConfig,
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
  const { user } = getSyncStatus();
  const dot = document.getElementById("sync-dot");
  const label = document.getElementById("sync-label");
  if (user) {
    dot.className = "sync-dot online";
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
            <h2 style="margin:0;">${courseObj.course.icon || "📘"} ${courseObj.course.title}</h2>
          </div>
          <span class="badge badge-green">${t(lang, "noLivesBadge")}</span>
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

async function loadDemoCourse() {
  const res = await fetch("./sample-course.json");
  const json = await res.json();
  const parsed = parseAndValidateCourseJson(JSON.stringify(json));
  const { mergedCourse } = mergeCourseChunk(store.courses[parsed.course.id], parsed);
  store.upsertCourse(mergedCourse);
}

function openModal(id) {
  document.getElementById(id).classList.remove("hidden");
  if (id === "sync-modal") refreshSyncModal();
}

function closeModal(id) {
  document.getElementById(id).classList.add("hidden");
}

function refreshSyncModal() {
  const lang = store.progress.lang;
  const { user } = getSyncStatus();
  const banner = document.getElementById("sync-status-banner");
  const authForm = document.getElementById("sync-auth-form");
  const connected = document.getElementById("sync-connected-actions");
  const cfgInput = document.getElementById("sync-config-input");

  const existingCfg = getSavedFirebaseConfig();
  if (existingCfg && !cfgInput.value) cfgInput.value = JSON.stringify(existingCfg, null, 2);

  if (user) {
    banner.textContent = t(lang, "syncConnected", { email: user.email });
    authForm.classList.add("hidden");
    connected.classList.remove("hidden");
  } else {
    banner.textContent = t(lang, "syncOffline");
    authForm.classList.remove("hidden");
    connected.classList.add("hidden");
  }
}

function wireEvents() {
  document.getElementById("nav-home-btn").addEventListener("click", () => {
    store.ui.view = "landing";
    renderApp();
  });
  document.getElementById("nav-courses-btn").addEventListener("click", () => {
    store.ui.view = "landing";
    renderApp();
  });
  document.getElementById("nav-stats-btn").addEventListener("click", () => {
    store.ui.view = "stats";
    renderApp();
  });
  document.getElementById("nav-import-btn").addEventListener("click", () => openModal("import-modal"));
  document.getElementById("nav-sync-btn").addEventListener("click", () => openModal("sync-modal"));
  document.getElementById("lang-toggle-btn").addEventListener("click", () => {
    store.setLanguage(store.progress.lang === "en" ? "de" : "en");
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  // Import / Merge Modal
  const textarea = document.getElementById("import-textarea");
  const previewBox = document.getElementById("import-preview-box");
  const errBox = document.getElementById("import-error-box");
  const applyBtn = document.getElementById("apply-import-btn");

  document.getElementById("import-file-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (file) textarea.value = await file.text();
  });

  document.getElementById("import-sample-btn").addEventListener("click", async () => {
    await loadDemoCourse();
    closeModal("import-modal");
  });

  document.getElementById("preview-merge-btn").addEventListener("click", () => {
    errBox.classList.add("hidden");
    previewBox.classList.add("hidden");
    applyBtn.classList.add("hidden");
    try {
      const parsed = parseAndValidateCourseJson(textarea.value);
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

  applyBtn.addEventListener("click", () => {
    if (!pendingMerge) return;
    store.upsertCourse(pendingMerge);
    pendingMerge = null;
    textarea.value = "";
    previewBox.classList.add("hidden");
    applyBtn.classList.add("hidden");
    closeModal("import-modal");
  });

  // Sync Modal
  const syncErr = document.getElementById("sync-error-box");
  const runSyncAction = async (fn) => {
    syncErr.classList.add("hidden");
    try {
      await fn();
      refreshSyncModal();
    } catch (err) {
      syncErr.textContent = err.message;
      syncErr.classList.remove("hidden");
    }
  };

  document.getElementById("sync-signin-btn").addEventListener("click", () => {
    const email = document.getElementById("sync-email").value.trim();
    const pw = document.getElementById("sync-password").value;
    runSyncAction(() => signInEmail(email, pw));
  });
  document.getElementById("sync-signup-btn").addEventListener("click", () => {
    const email = document.getElementById("sync-email").value.trim();
    const pw = document.getElementById("sync-password").value;
    runSyncAction(() => signUpEmail(email, pw));
  });
  document.getElementById("sync-signout-btn").addEventListener("click", () => runSyncAction(signOutUser));
  document.getElementById("sync-now-btn").addEventListener("click", () => store.forcePushAll());
  document.getElementById("save-firebase-config-btn").addEventListener("click", () => {
    runSyncAction(async () => {
      const cfg = JSON.parse(document.getElementById("sync-config-input").value);
      saveFirebaseConfig(cfg);
      await initFirebaseSync({});
    });
  });

  // Track active study minutes automatically while in a course
  setInterval(() => {
    if (!document.hidden && store.ui.view === "course") {
      store.logStudyMinute(store.ui.tab);
    }
  }, 60 * 1000);
}

async function bootstrap() {
  wireEvents();
  store.subscribe(() => renderApp());
  await store.initCloud(() => {
    updateSyncBadge();
    if (!document.getElementById("sync-modal").classList.contains("hidden")) {
      refreshSyncModal();
    }
  });
  renderApp();
}

bootstrap();
