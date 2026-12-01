/**
 * Client-side line-preserving PDF/Text extraction, automatic & manual
 * chapter/page-range slicing, and deep deterministic AI prompt generation.
 */

const PDFJS_VER = "6.5.438";
let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      const mod = await import(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/build/pdf.min.mjs`);
      const lib = mod.getDocument ? mod : mod.default;
      const workerRes = await fetch(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/build/pdf.worker.min.mjs`);
      if (workerRes.ok) {
        const workerCode = await workerRes.text();
        lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(
          new Blob([workerCode], { type: "text/javascript" })
        );
      } else {
        lib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/build/pdf.worker.min.mjs`;
      }
      return lib;
    })();
  }
  return pdfjsLibPromise;
}

export async function extractTextFromFile(file) {
  const name = (file?.name || "").toLowerCase();
  if (!name.endsWith(".pdf")) {
    return await file.text();
  }
  const pdfjsLib = await getPdfJs();
  const buf = await file.arrayBuffer();
  const pdfDoc = await pdfjsLib.getDocument({
    data: new Uint8Array(buf),
    cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/standard_fonts/`
  }).promise;

  const pages = [];
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const lines = [];
    let currentLine = "";
    let lastY = null;

    for (const item of content.items) {
      const str = item.str || "";
      const y = item.transform ? item.transform[5] : null;
      const yChanged = lastY !== null && y !== null && Math.abs(y - lastY) > 3;

      if (yChanged && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine += (currentLine && str && !currentLine.endsWith(" ") && !str.startsWith(" ") ? " " : "") + str;
      }
      if (item.hasEOL && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = "";
        lastY = null;
      } else if (y !== null) {
        lastY = y;
      }
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    const pageText = lines.join("\n").trim();
    if (pageText) pages.push(`--- Seite / Page ${p} ---\n${pageText}`);
  }
  return pages.join("\n\n");
}

export function slugifyCourseId(title) {
  return (title || "my-course")
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "my-course";
}

function isTocLine(line) {
  return /\.{3,}\s*\d+\s*$/.test(line) || /\s{4,}\d{1,4}\s*$/.test(line);
}

function detectChapterHeading(rawLine, splitMode) {
  const line = rawLine.trim();
  if (!line || line.length < 3 || line.length > 110) return null;
  if (line.startsWith("--- Seite / Page")) return null;
  if (isTocLine(line)) return null;
  if (/[,;=]$/.test(line)) return null;

  if (/^(?:kapitel|chapter|teil|abschnitt|vorlesung|lektion|modul|unit|section)\s+(?:\d+|[IVXLCDM]+)\b/i.test(line)) {
    return line;
  }
  if (/^§\s*\d+[a-z]?\b/.test(line)) {
    return line;
  }

  const md = line.match(/^(#{1,3})\s+(.+)$/);
  if (md) {
    if (splitMode === "top" && md[1].length > 2) return null;
    return md[2].trim();
  }

  const numMatch = splitMode === "top"
    ? line.match(/^(\d{1,2})\.?\s+([A-ZÄÖÜ][^\n]{2,100})$/)
    : line.match(/^(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s+([A-ZÄÖÜ][^\n]{2,100})$/);

  if (numMatch) {
    const firstNum = Number(numMatch[1].split(".")[0]);
    if (firstNum >= 1 && firstNum <= 50 && !/^(?:Prozent|%|Euro|EUR|USD|Mio|Mrd)\b/i.test(numMatch[2])) {
      return line;
    }
  }

  return null;
}

function sliceSlideDeckByLabels(text) {
  const pages = text.split(/(?=^--- Seite \/ Page \d+ ---$)/m).filter((p) => p.trim());
  if (pages.length < 6) return null;

  const isCandidateLabel = (l) => {
    const s = l.trim();
    if (s.length < 4 || s.length > 55) return false;
    if (/^\d+$/.test(s) || /^www\./i.test(s) || /^\d{2}\.\d{2}\.\d{4}$/.test(s)) return false;
    if (/[.,;?:=]$/.test(s)) return false;
    return /^[A-ZÄÖÜ]/.test(s);
  };

  const pageEdges = pages.map((pg) => {
    const lines = pg.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("--- Seite / Page"));
    const bottom = lines.slice(-3).reverse().filter(isCandidateLabel);
    const top = lines.slice(0, 3).filter(isCandidateLabel);
    return { text: pg.trim(), candidates: [...new Set([...bottom, ...top])] };
  });

  const freq = new Map();
  for (const pe of pageEdges) {
    for (const c of pe.candidates) {
      freq.set(c, (freq.get(c) || 0) + 1);
    }
  }

  const maxAllowed = Math.ceil(pages.length * 0.65);
  const validLabels = new Set(
    [...freq.entries()]
      .filter(([, count]) => count >= 3 && count <= maxAllowed)
      .map(([lbl]) => lbl)
  );
  if (validLabels.size < 2) return null;

  const sections = [];
  let currentLabel = "Einführung";
  let currentPages = [];

  for (const pe of pageEdges) {
    const matched = pe.candidates.find((c) => validLabels.has(c));
    if (matched && matched !== currentLabel) {
      if (currentPages.length) {
        sections.push({ title: currentLabel, text: currentPages.join("\n\n") });
      }
      currentLabel = matched;
      currentPages = [pe.text];
    } else {
      currentPages.push(pe.text);
    }
  }
  if (currentPages.length) {
    sections.push({ title: currentLabel, text: currentPages.join("\n\n") });
  }
  return sections.length >= 2 ? sections : null;
}

export function splitByFixedSize(rawText, maxChars = 25000, labelPrefix = "Part") {
  const text = (rawText || "").trim();
  if (!text) return [];
  if (text.length <= maxChars) return [{ title: labelPrefix, text, isSubSlice: false }];

  const blocks = text.split(/\n{2,}/);
  const rawParts = [];
  let current = "";

  for (const block of blocks) {
    if (block.length > maxChars) {
      if (current) {
        rawParts.push(current.trim());
        current = "";
      }
      for (let i = 0; i < block.length; i += maxChars) {
        rawParts.push(block.slice(i, i + maxChars).trim());
      }
      continue;
    }
    if ((current + "\n\n" + block).length > maxChars && current) {
      rawParts.push(current.trim());
      current = block;
    } else {
      current = current ? `${current}\n\n${block}` : block;
    }
  }
  if (current.trim()) rawParts.push(current.trim());

  return rawParts.map((part, idx) => ({
    title: rawParts.length > 1 ? `${labelPrefix} (${idx + 1}/${rawParts.length})` : labelPrefix,
    text: part,
    isSubSlice: rawParts.length > 1
  }));
}

export function sliceScriptSmart(rawText, splitMode = "auto", maxChapterChars = 25000) {
  const text = (rawText || "").trim();
  if (!text) return [];

  if (splitMode === "size") {
    const cap = maxChapterChars >= 999999 ? 25000 : maxChapterChars;
    return splitByFixedSize(text, cap, "Chunk");
  }

  const lines = text.split(/\r?\n/);
  let sections = [];
  let currentTitle = "Intro / Vorwort";
  let currentLines = [];

  for (const line of lines) {
    const heading = detectChapterHeading(line, splitMode);
    if (heading) {
      if (currentLines.join("\n").trim()) {
        sections.push({ title: currentTitle, text: currentLines.join("\n").trim() });
      }
      currentTitle = heading.replace(/^#+\s*/, "");
      currentLines = [line];
    } else {
      currentLines.push(line);
    }
  }
  if (currentLines.join("\n").trim()) {
    sections.push({ title: currentTitle, text: currentLines.join("\n").trim() });
  }

  if (sections.length <= 2) {
    const slideSections = sliceSlideDeckByLabels(text);
    if (slideSections) {
      sections = slideSections;
    } else if (sections.length <= 1) {
      const cap = maxChapterChars >= 999999 ? 25000 : maxChapterChars;
      return splitByFixedSize(text, cap, "Section");
    }
  }

  const merged = [];
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    if (sec.text.length < 450 && i < sections.length - 1) {
      sections[i + 1].text = `${sec.text}\n\n${sections[i + 1].text}`;
      if (merged.length === 0 && sections[i + 1].title === "Intro / Vorwort") {
        sections[i + 1].title = sec.title;
      }
    } else if (sec.text.length < 450 && merged.length > 0) {
      merged[merged.length - 1].text += `\n\n${sec.text}`;
    } else {
      merged.push(sec);
    }
  }

  const finalChunks = [];
  for (const sec of merged) {
    if (sec.text.length > maxChapterChars) {
      finalChunks.push(...splitByFixedSize(sec.text, maxChapterChars, sec.title));
    } else {
      finalChunks.push({ title: sec.title, text: sec.text, isSubSlice: false });
    }
  }
  return finalChunks;
}

function parsePageMap(rawText) {
  const pageBlocks = (rawText || "").split(/(?=^--- Seite \/ Page \d+ ---$)/m);
  const pageMap = new Map();
  for (const blk of pageBlocks) {
    const m = blk.match(/^--- Seite \/ Page (\d+) ---/);
    if (m) pageMap.set(Number(m[1]), blk.trim());
  }
  return pageMap;
}

export function sliceByManualRanges(rawText, rangesSpec, maxChapterChars = 25000) {
  const text = (rawText || "").trim();
  if (!text) return [];

  const pageMap = parsePageMap(text);
  const spec = (rangesSpec || "").trim();

  if (pageMap.size === 0) {
    const markerSplit = text.split(/^===\s*(.+?)\s*===$/m);
    if (markerSplit.length > 1) {
      const out = [];
      for (let i = 1; i < markerSplit.length; i += 2) {
        const title = markerSplit[i].trim() || `Chapter ${(i + 1) / 2}`;
        const body = (markerSplit[i + 1] || "").trim();
        if (body) out.push(...splitByFixedSize(body, maxChapterChars, title));
      }
      return out;
    }
    return [{ title: "Manual Input", text, isSubSlice: false }];
  }

  if (!spec) return [];

  const rawEntries = spec.includes("\n") || spec.includes(":") || spec.includes("|")
    ? spec.split(/\r?\n/)
    : spec.split(",");

  const result = [];
  for (const rawLine of rawEntries) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(/^(\d+)(?:\s*[-–]\s*(\d+))?(?:\s*[:|]\s*(.+))?$/);
    if (!m) continue;

    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const title = m[3]?.trim() || (lo === hi ? `Seite ${lo}` : `Seiten ${lo}-${hi}`);

    const collected = [];
    for (let p = lo; p <= hi; p++) {
      if (pageMap.has(p)) collected.push(pageMap.get(p));
    }
    if (!collected.length) continue;

    const combined = collected.join("\n\n");
    if (combined.length > maxChapterChars) {
      result.push(...splitByFixedSize(combined, maxChapterChars, title));
    } else {
      result.push({ title, text: combined, isSubSlice: false });
    }
  }
  return result;
}

export function extractDetectedPageRangesText(rawText) {
  const sections = sliceScriptSmart(rawText, "auto", 999999);
  const lines = [];
  for (const sec of sections) {
    const matches = [...sec.text.matchAll(/^--- Seite \/ Page (\d+) ---$/gm)].map((m) => Number(m[1]));
    if (matches.length) {
      const first = matches[0];
      const last = matches[matches.length - 1];
      const range = first === last ? `${first}` : `${first}-${last}`;
      lines.push(`${range}: ${sec.title}`);
    }
  }
  return lines.join("\n");
}

export function buildChunkPrompt({
  existingCourse,
  newTitle,
  mode,
  depth = "deep",
  chunkIndex,
  totalChunks,
  chunkTitle,
  chunkText
}) {
  const isNew = !existingCourse;
  const courseId = isNew ? slugifyCourseId(newTitle) : existingCourse.course.id;
  const courseTitle = isNew ? (newTitle || "Neuer Kurs") : existingCourse.course.title;
  const baseOrder = existingCourse ? (existingCourse.topics?.length || 0) : 0;
  const prefixNum = String(baseOrder + chunkIndex + 1).padStart(2, "0");
  const chunkPrefix = `ch${prefixNum}`;
  const orderStart = baseOrder + chunkIndex + 1;

  const existingTopicsText = existingCourse?.topics?.length
    ? existingCourse.topics.map((t) => `- "${t.id}": ${t.title}`).join("\n")
    : `(none yet — create topic starting with id "${chunkPrefix}-t1")`;

  const depthDirectives = {
    deep: [
      "PEDAGOGY & DEPTH REQUIREMENTS (Kinnu Cards + Duolingo Path + Anki Flashcards):",
      "- NO-SUBTRACTION RULE: You may NEVER subtract, omit, or skip facts, definitions, legal paragraphs (§), nuances, or examples present in the source text. If you add extra intuition, context, or bridging examples NOT in the source text, you MUST mark them explicitly with '> **[KI-Zusatz]:** ...' (or '> **[AI Note]:** ...').",
      "- LEARNING PATH (SMALL CARDS, LONGER PATH, SPRINKLED QUIZZES): Create 2-5 focused nodes; each node MUST have 6-12 small, punchy steps (Kinnu style: max 2 short sentences or nested '- ' / '  - ' bullet lists or a Markdown comparison table per card).",
      "- STRICT CLUSTERING & PAIRING: Teach ONE concept or ONE formula per card and pair it with its worked example right on that card (or the very next card)—NEVER put all formulas on one card and all examples on another! NEVER ask a 'check' question about material that has not been taught in an earlier step of the same or previous node.",
      "- SPRINKLE QUIZZES THROUGHOUT: Alternate 1-2 teaching steps ('concept' / 'interactive_reveal') with a 'check' quiz step throughout the entire node (at least 3-4 'check' steps per node), NOT bunched only at the end.",
      "- FORMULA VARIABLE RULE: EVERY time a formula is shown in a Learning Path step OR on a Karteikarte, briefly define EVERY variable right below it (e.g. '- $w_j$: absolute Wichtigkeit').",
      "- FLASHCARDS (Anki style): 12-25 atomic active-recall cards covering every definition, distinction, legal rule, and formula (with variables defined).",
      "- FORMULAS: Extract EVERY formula/ratio with variable definitions and exam pitfalls in 'notes'.",
      "- EXAM QUESTIONS: 6-12 realistic Klausurfragen (mcq, multi, numeric with worked steps, open transfer with modelSolution & rubric)."
    ].join("\n"),
    balanced: [
      "DEPTH REQUIREMENT (BALANCED):",
      "- Never omit core facts from the text; mark any AI additions with '> **[KI-Zusatz]:** ...'.",
      "- Learning Path: 2-3 nodes (5-8 small scannable steps each), pair each formula with its example and define all variables, sprinkle 'check' steps throughout. Flashcards: 8-14 atomic cards. Exam Questions: 4-6 varied Klausurfragen."
    ].join("\n"),
    compact: [
      "DEPTH REQUIREMENT (COMPACT):",
      "- High-yield definitions, paired formula+example with variables defined, 5-8 flashcards, 1-2 nodes with sprinkled checks, and 3-4 practice questions. Mark any AI additions with '> **[KI-Zusatz]:** ...'."
    ].join("\n")
  }[depth] || "";

  const modeRules = {
    full: "Generate topics, learningPath, flashcards, formulas, and examQuestions for this chapter.",
    exam: "Generate ONLY examQuestions (8-14 deep Klausurfragen covering mcq, multi, numeric, open). Set learningPath: [], flashcards: [], formulas: []. Reuse existing topicIds or add a topics entry if needed.",
    cards_formulas: "Generate ONLY flashcards and formulas (plus topics if new) with all formula variables defined. Set learningPath: [] and examQuestions: [].",
    path: "Generate ONLY topics and learningPath nodes (6-12 small Kinnu-style steps per node, formula+example paired, variables defined, quizzes sprinkled throughout). Set flashcards: [], formulas: [], examQuestions: []."
  }[mode] || "Generate all sections.";

  return `You are a thorough university-level educational content compiler. Convert the chapter excerpt below ("${chunkTitle || `Part ${chunkIndex + 1}`}", chunk ${chunkIndex + 1} of ${totalChunks}) into a single valid JSON object matching StudyForge Schema v1.0.

${depthDirectives}

STRICT OUTPUT RULES:
1. ALWAYS wrap the entire output inside a single \`\`\`json ... \`\`\` code block with NO commentary before or after.
2. Escape every LaTeX backslash inside JSON strings (e.g. "\\\\frac{a}{b}", "\\\\beta", "\\\\sum"). Never leave raw line breaks inside string values (use \\n).
3. Use $...$ for inline math and $$...$$ for block math. Use Markdown tables ('| A | B |') and multi-level bullets ('- item\\n  - subitem') where helpful.
4. For numeric questions, verify your math carefully so correctAnswer matches modelSolution.
5. Keep course.id EXACTLY: "${courseId}".
6. Prefix ALL new IDs with "${chunkPrefix}" so nothing collides on merge (e.g. "${chunkPrefix}-t1", "lp-${chunkPrefix}-01", "fc-${chunkPrefix}-01", "fm-${chunkPrefix}-01", "ex-${chunkPrefix}-01"). Start topic order at ${orderStart}.
7. ${modeRules}
8. Match the language of the source script.
9. Vary correctIndex across 0, 1, 2, 3 (do not always place the right answer at index 0).

EXISTING TOPICS IN THIS COURSE:
${existingTopicsText}

JSON SCHEMA:
{
  "schemaVersion": "1.0",
  "course": { "id": "${courseId}", "title": "${courseTitle.replaceAll('"', '\\"')}", "subtitle": "", "icon": "📘", "accentColor": "#7c5cff", "language": "de" },
  "topics": [{ "id": "${chunkPrefix}-t1", "order": ${orderStart}, "title": "...", "description": "..." }],
  "learningPath": [{
    "id": "lp-${chunkPrefix}-01", "topicId": "${chunkPrefix}-t1", "order": ${orderStart}, "title": "...", "estimatedMinutes": 7, "xp": 75,
    "steps": [
      { "type": "concept", "title": "...", "body": "Small card: short text / nested bullets / table / formula + variable definitions + example" },
      { "type": "check", "questionType": "mcq | multi | numeric", "prompt": "...", "options": ["..."], "correctIndex": 2, "correctIndices": [0,2], "correctAnswer": 0.5, "tolerance": 0.01, "explanation": "..." },
      { "type": "interactive_reveal", "title": "...", "body": "...", "revealLabel": "Intuition aufdecken", "revealBody": "..." },
      { "type": "check", "questionType": "mcq | multi | numeric", "prompt": "...", "options": ["..."], "correctIndex": 1, "explanation": "..." }
    ]
  }],
  "flashcards": [{ "id": "fc-${chunkPrefix}-01", "topicId": "${chunkPrefix}-t1", "front": "...", "back": "... (if formula used, define all variables)", "hint": "...", "tags": ["..."] }],
  "formulas": [{ "id": "fm-${chunkPrefix}-01", "topicId": "${chunkPrefix}-t1", "title": "...", "latex": "without outer $$", "variables": [{ "symbol": "...", "meaning": "..." }], "notes": "...", "tags": ["..."] }],
  "examQuestions": [{ "id": "ex-${chunkPrefix}-01", "topicId": "${chunkPrefix}-t1", "difficulty": "easy | medium | hard", "points": 4, "questionType": "mcq | multi | numeric | open", "prompt": "...", "options": ["..."], "correctIndex": 1, "correctIndices": [1,3], "correctAnswer": 0.25, "tolerance": 0.01, "unit": "", "modelSolution": "...", "rubric": ["..."] }]
}

CHAPTER TEXT (${chunkTitle || `Part ${chunkIndex + 1}`}):
${chunkText}`;
}
