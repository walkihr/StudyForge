import { t } from "../i18n.js";
import { getCardMaturity } from "../srs.js";
import { getRelicState, renderRelicSvg, RELIC_STAGES } from "../relic.js";

export function renderStatsView(container, store) {
  const lang = store.progress.lang;
  const daily = store.progress.daily || {};
  const courses = Object.values(store.courses);
  const relic = getRelicState(store.progress.xp);

  let totalMinutes = 0;
  let totalAnswered = 0;
  let totalReviews = 0;
  const modeTotals = { path: 0, cards: 0, formulas: 0, exam: 0 };

  for (const d of Object.values(daily)) {
    totalMinutes += d.minutes || 0;
    totalAnswered += d.answered || 0;
    totalReviews += d.reviews || 0;
    for (const m of Object.keys(modeTotals)) {
      modeTotals[m] += d.byMode?.[m] || 0;
    }
  }

  const exams = store.progress.examHistory || [];
  const avgExam = exams.length ? `${Math.round(exams.reduce((s, e) => s + e.pct, 0) / exams.length)}%` : "—";

  const maturity = { new: 0, learning: 0, mature: 0 };
  for (const c of courses) {
    const map = store.progress.flashcards?.[c.course.id] || {};
    for (const fc of c.flashcards || []) {
      maturity[getCardMaturity(map[fc.id])] += 1;
    }
  }
  const totalCards = maturity.new + maturity.learning + maturity.mature;

  const milestonesHtml = RELIC_STAGES.map((st, idx) => {
    const done = relic.totalXp >= st.maxXp;
    const cur = idx === relic.stageIndex;
    return `<span class="badge ${done ? "badge-green" : cur ? "badge-amber" : ""}" title="${st.minXp} XP">${st.icon} ${st.name}</span>`;
  }).join("");

  container.innerHTML = `
    <div class="row-between" style="margin-bottom:18px;">
      <h1 style="margin:0;">📊 ${t(lang, "statsTitle")}</h1>
      <span class="badge">🔥 ${store.getStreakDays()} ${t(lang, "streakDays")}</span>
    </div>

    <div class="kpi-grid" style="margin-bottom:20px;">
      <div class="kpi-box"><div class="kpi-val">⚡ ${store.progress.xp}</div><div class="kpi-lbl">${t(lang, "totalXp")}</div></div>
      <div class="kpi-box"><div class="kpi-val">⏱ ${totalMinutes}m</div><div class="kpi-lbl">${t(lang, "statsTimeSpent")}</div></div>
      <div class="kpi-box"><div class="kpi-val">🎯 ${totalAnswered}</div><div class="kpi-lbl">${t(lang, "statsAnswered")}</div></div>
      <div class="kpi-box"><div class="kpi-val">🗂️ ${totalReviews}</div><div class="kpi-lbl">${t(lang, "statsReviews")}</div></div>
      <div class="kpi-box"><div class="kpi-val">📝 ${avgExam}</div><div class="kpi-lbl">${t(lang, "examAccuracy")}</div></div>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <div class="row-between">
        <h3 style="margin:0;">${t(lang, "statsHeatmap")}</h3>
        <div class="row-gap muted" style="font-size:0.78rem;">
          <span>${t(lang, "statsLess")}</span>
          <span class="hm-cell"></span>
          <span class="hm-cell hm-l1"></span>
          <span class="hm-cell hm-l2"></span>
          <span class="hm-cell hm-l3"></span>
          <span class="hm-cell hm-l4"></span>
          <span>${t(lang, "statsMore")}</span>
        </div>
      </div>
      <div class="heatmap-wrap mt-2">${buildHeatmapHtml(daily)}</div>
    </div>

    <div class="stats-grid">
      <div class="card" style="border-color:rgba(255,209,0,0.35); background:linear-gradient(180deg, rgba(200,138,30,0.10), var(--bg-card) 140px);">
        <div class="row-between">
          <h3 style="margin:0; color:var(--gold);">${relic.icon} ${relic.phase === "hearthstone" ? "Carving Your Hearthstone" : "Growing the World Tree"}</h3>
          <span class="badge">${relic.name}</span>
        </div>
        <div style="text-align:center; margin:8px 0;">${renderRelicSvg(store.progress.xp)}</div>
        <p class="muted" style="text-align:center; font-size:0.88rem; margin:0 0 12px;">${relic.lore}</p>
        <div class="row-between" style="font-size:0.82rem; margin-bottom:4px;">
          <span>Stage Progress: <strong>${relic.currentInStage} / ${relic.neededForStage} XP</strong></span>
          <span><strong>${relic.xpToNext} XP</strong> to next stage</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${relic.pct}%"></div></div>
        <details class="mt-2">
          <summary class="muted" style="cursor:pointer; font-size:0.82rem;">View Forge Milestones (Hearthstone → World Tree)</summary>
          <div class="row-gap mt-1">${milestonesHtml}</div>
        </details>
      </div>

      <div class="card">
        <h3 style="margin-top:0;">${t(lang, "statsCardMaturity")}</h3>
        ${totalCards === 0
          ? `<p class="muted">${t(lang, "noDataYet")}</p>`
          : `
            <div class="progress-track" style="height:18px; display:flex;">
              <div style="width:${(maturity.mature / totalCards) * 100}%; background:var(--wow-uncommon);"></div>
              <div style="width:${(maturity.learning / totalCards) * 100}%; background:var(--wow-legendary);"></div>
              <div style="width:${(maturity.new / totalCards) * 100}%; background:#334155;"></div>
            </div>
            <div class="row-gap mt-2">
              <span class="badge badge-green">${t(lang, "cardsMature")}: ${maturity.mature}</span>
              <span class="badge badge-amber">${t(lang, "cardsLearning")}: ${maturity.learning}</span>
              <span class="badge">${t(lang, "cardsNew")}: ${maturity.new}</span>
            </div>
          `}
        <hr class="divider" />
        <h3 style="margin-top:0;">${t(lang, "statsModeBreakdown")}</h3>
        <div class="row-gap">
          <span class="badge">🛤️ Path: ${modeTotals.path}</span>
          <span class="badge">🗂️ Cards: ${modeTotals.cards}</span>
          <span class="badge">📐 Formulas: ${modeTotals.formulas}</span>
          <span class="badge">📝 Exam: ${modeTotals.exam}</span>
        </div>
      </div>
    </div>

    <div class="card mt-2">
      <h3 style="margin-top:0;">${t(lang, "statsExamTrend")}</h3>
      ${buildExamTrendSvg(exams, lang)}
    </div>

    <div class="card mt-2" style="border-color:rgba(239,68,68,0.35);">
      <div class="row-between">
        <div>
          <h3 style="margin:0; color:#fca5a5;">🔄 Reset Global Progress</h3>
          <p class="muted" style="margin:4px 0 0; font-size:0.86rem;">
            Clears XP, streaks, heatmap, completed nodes, flashcard schedules &amp; exam history across all devices. Keeps your imported courses &amp; loot rarity tags.
          </p>
        </div>
        <button class="btn btn-danger" id="stats-reset-all-btn" type="button">Reset All Progress</button>
      </div>
    </div>
  `;

  container.querySelector("#stats-reset-all-btn")?.addEventListener("click", () => {
    if (confirm("Reset ALL study progress, XP, streaks, flashcards, and exam history across all devices? (Your courses will stay intact.)")) {
      store.resetAllProgress();
    }
  });
}

function buildHeatmapHtml(daily) {
  const cells = [];
  const today = new Date();
  const totalDays = 112;
  for (let i = totalDays - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const xp = daily[key]?.xp || 0;
    const mins = daily[key]?.minutes || 0;
    let cls = "hm-cell";
    if (xp >= 150) cls += " hm-l4";
    else if (xp >= 75) cls += " hm-l3";
    else if (xp >= 25) cls += " hm-l2";
    else if (xp > 0 || mins > 0) cls += " hm-l1";
    cells.push(`<div class="${cls}" title="${key}: ${xp} XP, ${mins} min"></div>`);
  }
  return `<div class="heatmap-grid">${cells.join("")}</div>`;
}

function buildExamTrendSvg(exams, lang) {
  if (!exams.length) return `<p class="muted">${t(lang, "noDataYet")}</p>`;
  const recent = exams.slice(-15);
  const w = 640;
  const h = 150;
  const pad = 20;
  const pts = recent.map((e, idx) => {
    const x = recent.length === 1 ? w / 2 : pad + (idx / (recent.length - 1)) * (w - pad * 2);
    const y = h - pad - (e.pct / 100) * (h - pad * 2);
    return { x, y, pct: e.pct };
  });
  const line = pts.map((p) => `${p.x},${p.y}`).join(" ");
  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%; max-height:170px;">
      <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#3d3528" />
      <line x1="${pad}" y1="${pad}" x2="${w - pad}" y2="${pad}" stroke="#3d3528" stroke-dasharray="4 4" />
      <polyline fill="none" stroke="#c88a1e" stroke-width="3" points="${line}" />
      ${pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="5" fill="#ffd100"><title>${p.pct}%</title></circle>`).join("")}
    </svg>
  `;
}
