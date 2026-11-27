export function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Renders lightweight Markdown while shielding $...$ and $$...$$ LaTeX
 * expressions from underscore/asterisk mangling before KaTeX runs.
 */
export function renderRichText(raw = "") {
  if (!raw) return "";
  const mathTokens = [];
  let text = String(raw);

  // Extract $$...$$ and $...$ before escaping HTML or parsing Markdown
  text = text.replace(/\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+?\$/g, (match) => {
    const idx = mathTokens.length;
    mathTokens.push(match);
    return `@@MATH_${idx}@@`;
  });

  // Extract fenced code blocks
  const codeBlocks = [];
  text = text.replace(/```([\s\S]*?)```/g, (_, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${escapeHtml(code.trim())}</code></pre>`);
    return `@@CODE_${idx}@@`;
  });

  text = escapeHtml(text);

  // Inline code, bold, italic
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");

  // Paragraphs & line breaks
  const paragraphs = text.split(/\n{2,}/).map((p) => {
    const lines = p.split("\n").join("<br />");
    return lines.startsWith("@@CODE_") ? lines : `<p>${lines}</p>`;
  });
  let html = paragraphs.join("");

  // Restore code blocks & math tokens safely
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
