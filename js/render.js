export function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Renders Markdown (headings, bullet/numbered lists, callouts, bold/italic, code)
 * while shielding $...$ and $$...$$ LaTeX math from underscore/asterisk mangling.
 */
export function renderRichText(raw = "") {
  if (!raw) return "";
  const mathTokens = [];
  let text = String(raw);

  text = text.replace(/\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+?\$/g, (match) => {
    const idx = mathTokens.length;
    mathTokens.push(match);
    return `@@MATH_${idx}@@`;
  });

  const codeBlocks = [];
  text = text.replace(/```([\s\S]*?)```/g, (_, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${escapeHtml(code.trim())}</code></pre>`);
    return `\n\n@@CODE_${idx}@@\n\n`;
  });

  const formatInline = (str) => {
    let s = escapeHtml(str);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
    return s;
  };

  const lines = text.split(/\r?\n/);
  const blocks = [];
  let listType = null;
  let listItems = [];
  let paraLines = [];

  const flushPara = () => {
    if (!paraLines.length) return;
    const joined = paraLines.join("\n").trim();
    if (joined) {
      if (/^@@CODE_\d+@@$/.test(joined)) blocks.push(joined);
      else blocks.push(`<p>${formatInline(joined).replaceAll("\n", "<br />")}</p>`);
    }
    paraLines = [];
  };

  const flushList = () => {
    if (!listType || !listItems.length) return;
    blocks.push(
      `<${listType} class="rich-list">${listItems.map((it) => `<li>${formatInline(it)}</li>`).join("")}</${listType}>`
    );
    listType = null;
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushPara();
      flushList();
      continue;
    }
    if (/^@@CODE_\d+@@$/.test(line)) {
      flushPara();
      flushList();
      blocks.push(line);
      continue;
    }
    const hMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (hMatch) {
      flushPara();
      flushList();
      blocks.push(`<h4 class="rich-h">${formatInline(hMatch[1])}</h4>`);
      continue;
    }
    const bqMatch = line.match(/^>\s*(.+)$/);
    if (bqMatch) {
      flushPara();
      flushList();
      blocks.push(`<blockquote class="rich-callout">${formatInline(bqMatch[1])}</blockquote>`);
      continue;
    }
    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      flushPara();
      if (listType && listType !== "ul") flushList();
      listType = "ul";
      listItems.push(ulMatch[1]);
      continue;
    }
    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      flushPara();
      if (listType && listType !== "ol") flushList();
      listType = "ol";
      listItems.push(olMatch[1]);
      continue;
    }
    flushList();
    paraLines.push(rawLine);
  }
  flushPara();
  flushList();

  let html = blocks.join("");
  html = html.replace(/@@CODE_(\d+)@@/g, (_, i) => codeBlocks[Number(i)]);
  html = html.replace(/@@MATH_(\d+)@@/g, (_, i) => escapeHtml(mathTokens[Number(i)]));
  return html;
}

export function typesetMath(rootEl) {
  if (!rootEl || typeof window.renderMathInElement !== "function") return;
  try {
    window.renderMathInElement(rootEl, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false }
      ],
      throwOnError: false
    });
  } catch (err) {
    console.warn("KaTeX render warning:", err);
  }
}
