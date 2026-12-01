import { t } from "../i18n.js";
import { renderRichText, typesetMath, escapeHtml } from "../render.js";

export function renderFormulasView(container, courseObj, store) {
  const lang = store.progress.lang;
  const formulas = courseObj.formulas || [];
  let query = "";
  let topicFilter = "all";

  function draw() {
    const q = query.trim().toLowerCase();
    const filtered = formulas.filter((f) => {
      if (topicFilter !== "all" && f.topicId !== topicFilter) return false;
      if (!q) return true;
      const blob = [
        f.title,
        f.latex,
        f.notes,
        ...(f.tags || []),
        ...(f.variables || []).map((v) => `${v.symbol} ${v.meaning}`)
      ].join(" ").toLowerCase();
      return blob.includes(q);
    });

    const topicOptions = (courseObj.topics || [])
      .map((tp) => `<option value="${tp.id}" ${topicFilter === tp.id ? "selected" : ""}>${tp.title}</option>`)
      .join("");

    container.innerHTML = `
      <div class="card" style="margin-bottom:18px;">
        <div class="row-gap">
          <input type="text" id="fm-search" style="flex:1; min-width:220px;" value="${escapeHtml(query)}" placeholder="${t(lang, "formulasSearch")}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore />
          <select id="fm-topic" style="width:auto;">
            <option value="all">${t(lang, "allTopics")}</option>
            ${topicOptions}
          </select>
        </div>
      </div>

      <div class="formula-grid">
        ${filtered.map((f) => `
          <article class="card">
            <div class="row-between">
              <h3 style="margin:0; font-size:1.04rem;">${escapeHtml(f.title)}</h3>
              <button class="btn btn-ghost btn-sm" data-copy-latex="${escapeHtml(f.latex)}">${t(lang, "copyLatex")}</button>
            </div>
            <div class="formula-display">$$${f.latex}$$</div>
            ${(f.variables || []).length ? `
              <ul class="rich-list" style="margin:8px 0; font-size:0.86rem;">
                ${f.variables.map((v) => `<li><code>$${v.symbol}$</code>: ${renderRichText(v.meaning).replace(/^<p>|<\/p>$/g, "")}</li>`).join("")}
              </ul>` : ""}
            ${f.notes ? `<div class="muted lesson-body" style="font-size:0.86rem;">${renderRichText(f.notes)}</div>` : ""}
            <div class="row-gap mt-1">
              ${(f.tags || []).map((tg) => `<span class="badge">#${escapeHtml(tg)}</span>`).join("")}
            </div>
          </article>
        `).join("")}
      </div>
    `;

    typesetMath(container);

    const searchEl = container.querySelector("#fm-search");
    searchEl.addEventListener("input", (e) => {
      query = e.target.value;
      const pos = e.target.selectionStart;
      draw();
      const refocused = container.querySelector("#fm-search");
      refocused.focus();
      refocused.setSelectionRange(pos, pos);
    });

    container.querySelector("#fm-topic").addEventListener("change", (e) => {
      topicFilter = e.target.value;
      draw();
    });

    container.querySelectorAll("[data-copy-latex]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await navigator.clipboard.writeText(btn.dataset.copyLatex);
        const orig = btn.textContent;
        btn.textContent = t(lang, "copied");
        setTimeout(() => { btn.textContent = orig; }, 1200);
      });
    });
  }

  draw();
}
