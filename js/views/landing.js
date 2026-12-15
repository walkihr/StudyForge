import { t } from "../i18n.js";
import { escapeHtml } from "../render.js";

export function renderLanding(container, store, handlers) {
  const lang = store.progress.lang;
  const courses = Object.values(store.courses);
  const streak = store.getStreakDays();
  const totalDue = courses.reduce((sum, c) => sum + store.getDueCardsCount(c.course.id), 0);

  const courseCardsHtml = courses.length === 0
    ? `
      <div class="card mt-3" style="text-align:center; padding:40px 24px;">
        <div style="font-size:2.4rem;">📚</div>
        <h3 class="mt-1">${t(lang, "importFirstCourse")}</h3>
        <p class="muted">${t(lang, "importHint")}</p>
        <div class="row-gap mt-2" style="justify-content:center;">
          <button class="btn btn-primary" id="landing-demo-btn">${t(lang, "loadDemo")}</button>
          <button class="btn btn-secondary" id="landing-import-btn">${t(lang, "navImport")}</button>
        </div>
      </div>
    `
    : `<div class="course-grid mt-3">${courses.map((c) => renderCourseCard(c, store, lang)).join("")}</div>`;

  container.innerHTML = `
    <section class="hero">
      <div class="row-between">
        <div>
          <h1>${t(lang, "heroTitle")}</h1>
          <p class="muted" style="margin:0;">${t(lang, "heroSub")}</p>
        </div>
        <div class="row-gap">
          <button class="btn btn-secondary" id="hero-demo-btn">${t(lang, "loadDemo")}</button>
          <button class="btn btn-primary" id="hero-import-btn">${t(lang, "navImport")}</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-val">🔥 ${streak}</div>
          <div class="kpi-lbl">${t(lang, "streakDays")}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-val">⚡ ${store.progress.xp}</div>
          <div class="kpi-lbl">${t(lang, "totalXp")}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-val">🗂️ ${totalDue}</div>
          <div class="kpi-lbl">${t(lang, "dueCards")}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-val">📘 ${courses.length}</div>
          <div class="kpi-lbl">${t(lang, "coursesCount")}</div>
        </div>
      </div>
    </section>
    ${courseCardsHtml}
  `;

  container.querySelector("#hero-demo-btn")?.addEventListener("click", handlers.onLoadDemo);
  container.querySelector("#landing-demo-btn")?.addEventListener("click", handlers.onLoadDemo);
  container.querySelector("#hero-import-btn")?.addEventListener("click", handlers.onOpenImport);
  container.querySelector("#landing-import-btn")?.addEventListener("click", handlers.onOpenImport);

  container.querySelectorAll("[data-open-course]").forEach((btn) => {
    btn.addEventListener("click", () => handlers.onOpenCourse(btn.dataset.openCourse));
  });
  container.querySelectorAll("[data-customize-course]").forEach((btn) => {
    btn.addEventListener("click", () => handlers.onCustomizeCourse?.(btn.dataset.customizeCourse));
  });
  container.querySelectorAll("[data-export-course]").forEach((btn) => {
    btn.addEventListener("click", () => handlers.onExportCourse(btn.dataset.exportCourse));
  });
  container.querySelectorAll("[data-delete-course]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (confirm(t(lang, "confirmDelete"))) {
        store.deleteCourse(btn.dataset.deleteCourse);
      }
    });
  });
}

function renderCourseCard(courseObj, store, lang) {
  const id = courseObj.course.id;
  const accent = courseObj.course.accentColor || "#7c5cff";
  const nodes = courseObj.learningPath || [];
  const doneMap = store.progress.completedNodes?.[id] || {};
  const doneCount = nodes.filter((n) => doneMap[n.id]).length;
  const pct = nodes.length ? Math.round((doneCount / nodes.length) * 100) : 0;
  const due = store.getDueCardsCount(id);

  const exams = (store.progress.examHistory || []).filter((e) => e.courseId === id);
  const examAvg = exams.length
    ? `${Math.round(exams.reduce((s, e) => s + e.pct, 0) / exams.length)}%`
    : "—";

  return `
    <article class="card course-card" style="--card-accent:${escapeHtml(accent)};">
      <div>
        <div class="row-between">
          <div class="course-icon" style="background:${escapeHtml(accent)}26;">
            ${escapeHtml(courseObj.course.icon || "📘")}
          </div>
          <span class="badge">${due} ${t(lang, "dueCards")}</span>
        </div>
        <h3 class="mt-2" style="margin-bottom:4px;">${escapeHtml(courseObj.course.title)}</h3>
        <p class="muted" style="margin:0; font-size:0.88rem;">${escapeHtml(courseObj.course.subtitle || "")}</p>
      </div>

      <div>
        <div class="row-between" style="font-size:0.82rem; margin-bottom:6px;">
          <span class="muted">${t(lang, "overallProgress")}</span>
          <strong>${doneCount}/${nodes.length} (${pct}%)</strong>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%; background:${escapeHtml(accent)};"></div></div>
        <div class="row-between mt-2" style="font-size:0.82rem;">
          <span class="muted">${t(lang, "examAccuracy")}: <strong>${examAvg}</strong></span>
          <span class="muted">${(courseObj.formulas || []).length} Formulas · ${(courseObj.examQuestions || []).length} Qs</span>
        </div>
      </div>

      <div class="row-between">
        <button class="btn btn-primary" style="background:${escapeHtml(accent)};" data-open-course="${escapeHtml(id)}">${t(lang, "continueLearning")} →</button>
        <div class="row-gap">
          <button class="btn btn-ghost btn-sm" data-customize-course="${escapeHtml(id)}" title="Customize Course">🎨</button>
          <button class="btn btn-ghost btn-sm" data-export-course="${escapeHtml(id)}" title="${t(lang, "exportCourse")}">⬇</button>
          <button class="btn btn-ghost btn-sm" data-delete-course="${escapeHtml(id)}" title="${t(lang, "deleteCourse")}">🗑</button>
        </div>
      </div>
    </article>
  `;
}
