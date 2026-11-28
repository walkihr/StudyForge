/**
 * Client-side PDF/Text extraction, smart chunking, and automatic
 * deterministic AI prompt generation inside StudyForge.
 */

const PDFJS_VER = "6.5.438";
let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      const mod = await import(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/build/pdf.min.mjs`);
      const workerCode = await (
        await fetch(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/build/pdf.worker.min.mjs`)
      ).text();
      mod.GlobalWorkerOptions.workerSrc = URL.createObjectURL(
        new Blob([workerCode], { type: "text/javascript" })
      );
      return mod;
    })();
  }
  return pdfjsLibPromise;
}

export async function extractTextFromFile(file) {
  const name = (file?.name || "").toLowerCase();
  if (!name.endsWith(".pdf")) {
    return await file.text();
  }
  const pdfjs = await getPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdfjs.getPage(p);
    const content = await page.getTextContent();
    const text = content.items.map((it) => it.str).join(" ").replace(/\s{2,}/g, " ").trim();
    if (text) pages.push(`--- Seite / Page ${p} ---\n${text}`);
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

export function splitScriptIntoChunks(rawText, maxChars = 9000) {
  const text = (rawText || "").trim();
  if (!text) return [];
  if (text.length <= maxChars) return [text];

  const blocks = text.split(/\n{2,}/);
  const chunks = [];
  let current = "";

  for (const block of blocks) {
    if (block.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = "";
      }
      for (let i = 0; i < block.length; i += maxChars) {
        chunks.push(block.slice(i, i + maxChars).trim());
      }
      continue;
    }
    if ((current + "\n\n" + block).length > maxChars && current) {
      chunks.push(current.trim());
      current = block;
    } else {
      current = current ? `${current}\n\n${block}` : block;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

export function buildChunkPrompt({
  existingCourse,
  newTitle,
  mode,
  chunkIndex,
  totalChunks,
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
    : "(none yet — create 1-3 topics starting with id \"" + chunkPrefix + "-topic-1\")";

  const modeRules = {
    full: "Generate `topics`, `learningPath`, `flashcards`, `formulas`, and `examQuestions` for this chunk.",
    exam: "Generate ONLY `examQuestions` (5-10 realistic Klausurfragen covering mcq, multi, numeric, open). Set `learningPath: []`, `flashcards: []`, `formulas: []`. Reuse existing `topicId`s or add new `topics` only if needed.",
    cards_formulas: "Generate ONLY `flashcards` and `formulas` (plus `topics` if new). Set `learningPath: []` and `examQuestions: []`.",
    path: "Generate ONLY `topics` and `learningPath` nodes (3-6 interactive steps each). Set `flashcards: []`, `formulas: []`, `examQuestions: []`."
  }[mode] || "Generate all sections.";

  return `You are a deterministic educational content compiler. Convert the script excerpt below (Part ${chunkIndex + 1} of ${totalChunks}) into a single valid JSON object matching StudyForge Schema v1.0.

STRICT OUTPUT RULES:
1. ALWAYS wrap the entire output inside a single \`\`\`json ... \`\`\` code block with NO commentary before or after.
2. Escape every LaTeX backslash inside JSON strings (e.g. "\\\\frac{a}{b}", "\\\\beta", "\\\\sum"). Never leave raw line breaks inside string values (use \\n).
3. Use $...$ for inline math and $$...$$ for block math.
4. For numeric questions, verify your calculation carefully so \`correctAnswer\` matches \`modelSolution\`.
5. Keep \`course.id\` EXACTLY: "${courseId}".
6. Prefix ALL new IDs with "${chunkPrefix}" so nothing collides on merge (e.g. "${chunkPrefix}-t1", "lp-${chunkPrefix}-01", "fc-${chunkPrefix}-01", "fm-${chunkPrefix}-01", "ex-${chunkPrefix}-01"). Start topic \`order\` at ${orderStart}.
7. ${modeRules}
8. Match the language of the source script.

EXISTING TOPICS IN THIS COURSE:
${existingTopicsText}

JSON SCHEMA:
{
  "schemaVersion": "1.0",
  "course": { "id": "${courseId}", "title": "${courseTitle.replaceAll('"', '\\"')}", "subtitle": "", "icon": "📘", "accentColor": "#7c5cff", "language": "de" },
  "topics": [{ "id": "${chunkPrefix}-t1", "order": ${orderStart}, "title": "...", "description": "..." }],
  "learningPath": [{
    "id": "lp-${chunkPrefix}-01", "topicId": "${chunkPrefix}-t1", "order": ${orderStart}, "title": "...", "estimatedMinutes": 6, "xp": 60,
    "steps": [
      { "type": "concept", "title": "...", "body": "Markdown + $LaTeX$" },
      { "type": "interactive_reveal", "title": "...", "body": "...", "revealLabel": "Intuition aufdecken", "revealBody": "..." },
      { "type": "check", "questionType": "mcq | multi | numeric", "prompt": "...", "options": ["..."], "correctIndex": 0, "correctIndices": [0,1], "correctAnswer": 0.5, "tolerance": 0.01, "explanation": "..." }
    ]
  }],
  "flashcards": [{ "id": "fc-${chunkPrefix}-01", "topicId": "${chunkPrefix}-t1", "front": "...", "back": "...", "hint": "...", "tags": ["..."] }],
  "formulas": [{ "id": "fm-${chunkPrefix}-01", "topicId": "${chunkPrefix}-t1", "title": "...", "latex": "without outer $$", "variables": [{ "symbol": "...", "meaning": "..." }], "notes": "...", "tags": ["..."] }],
  "examQuestions": [{ "id": "ex-${chunkPrefix}-01", "topicId": "${chunkPrefix}-t1", "difficulty": "easy | medium | hard", "points": 4, "questionType": "mcq | multi | numeric | open", "prompt": "...", "options": ["..."], "correctIndex": 0, "correctIndices": [0,1], "correctAnswer": 0.25, "tolerance": 0.01, "unit": "", "modelSolution": "...", "rubric": ["..."] }]
}

SOURCE SCRIPT (PART ${chunkIndex + 1}/${totalChunks}):
${chunkText}`;
}
