export function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Renders Markdown (headings, multi-level nested lists, tables, callouts,
 * bold/italic, code) while shielding $...$ and $$...$$ LaTeX math.
 */
export function renderRichText(raw = "") {
  if (!raw) return "";
  const mathTokens = [];
  let text = String(raw);

  // 1. Shield $$...$$ and $...$ before Markdown parsing
  text = text.replace(/\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+?\$/g, (match) => {
    const idx = mathTokens.length;
    mathTokens.push(match);
    return `@@MATH_${idx}@@`;
  });

  // 2. Shield fenced code blocks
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

  const splitTableRow = (line) => {
    let t = line.trim();
    if (t.startsWith("|")) t = t.slice(1);
    if (t.endsWith("|")) t = t.slice(0, -1);
    return t.split("|").map((c) => c.trim());
  };

  const isTableSep = (line) => /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(line.trim());

  const lines = text.split(/\r?\n/);
  const blocks = [];
  let listStack = []; // [{ tag: "ul"|"ol", indent: number }]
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

  const flushLists = () => {
    while (listStack.length > 0) {
      const top = listStack.pop();
      blocks.push(`</li></${top.tag}>`);
    }
  };

  const pushListItem = (tag, indent, content) => {
    if (listStack.length === 0) {
      listStack.push({ tag, indent });
      blocks.push(`<${tag} class="rich-list"><li>${formatInline(content)}`);
      return;
    }

    const top = listStack[listStack.length - 1];
    if (indent > top.indent) {
      listStack.push({ tag, indent });
      blocks.push(`<${tag} class="rich-list nested"><li>${formatInline(content)}`);
      return;
    }

    while (listStack.length > 1 && indent < listStack[listStack.length - 1].indent) {
      const closed = listStack.pop();
      blocks.push(`</li></${closed.tag}>`);
    }

    const cur = listStack[listStack.length - 1];
    if (cur.tag !== tag) {
      listStack.pop();
      blocks.push(`</li></${cur.tag}>`);
      listStack.push({ tag, indent });
      blocks.push(`<${tag} class="rich-list${listStack.length > 1 ? " nested" : ""}"><li>${formatInline(content)}`);
    } else {
      blocks.push(`</li><li>${formatInline(content)}`);
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      flushPara();
      flushLists();
      continue;
    }

    if (/^@@CODE_\d+@@$/.test(line)) {
      flushPara();
      flushLists();
      blocks.push(line);
      continue;
    }

    // Markdown table: header row + separator row
    if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flushPara();
      flushLists();
      const headers = splitTableRow(line);
      i += 1; // skip separator
      const rows = [];
      while (i + 1 < lines.length && lines[i + 1].trim().includes("|") && !isTableSep(lines[i + 1])) {
        i += 1;
        rows.push(splitTableRow(lines[i]));
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows.map((r) => `<tr>${headers.map((_, ci) => `<td>${formatInline(r[ci] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody>`;
      blocks.push(`<div class="table-wrap"><table class="rich-table">${thead}${tbody}</table></div>`);
      continue;
    }

    const hMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (hMatch) {
      flushPara();
      flushLists();
      blocks.push(`<h4 class="rich-h">${formatInline(hMatch[1])}</h4>`);
      continue;
    }

    const bqMatch = line.match(/^>\s*(.+)$/);
    if (bqMatch) {
      flushPara();
      flushLists();
      const isAiAdd = /\[(?:KI-Zusatz|AI Addition|AI Note)\]/i.test(bqMatch[1]);
      blocks.push(`<blockquote class="rich-callout${isAiAdd ? " ai-add" : ""}">${formatInline(bqMatch[1])}</blockquote>`);
      continue;
    }

    const leading = rawLine.match(/^(\s*)/)[1].replace(/\t/g, "  ").length;
    const ulMatch = rawLine.match(/^\s*[-*•]\s+(.+)$/);
    if (ulMatch) {
      flushPara();
      pushListItem("ul", leading, ulMatch[1]);
      continue;
    }

    const olMatch = rawLine.match(/^\s*\d+[.)]\s+(.+)$/);
    if (olMatch) {
      flushPara();
      pushListItem("ol", leading, olMatch[1]);
      continue;
    }

    flushLists();
    paraLines.push(rawLine);
  }

  flushPara();
  flushLists();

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
