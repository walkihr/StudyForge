/**
 * Validates incoming course JSON (full or partial chunk), auto-repairs
 * common AI formatting issues (unescaped LaTeX, raw newlines), and merges
 * deterministically into an existing course without losing user progress.
 */

const LATEX_TRICKY_CMDS = /^(?:frac|forall|fbox|beta|bar|binom|begin|big|bf|text|times|theta|tau|tan|tilde|to|triangle|top|rightarrow|right|rho|rangle|neq|nu|nabla|not|natural|newline|nexists)\b/;

export function repairAiJson(rawText) {
  let s = rawText.trim();
  const fenceMatch = s.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$/i);
  if (fenceMatch) {
    s = fenceMatch[1].trim();
  } else if (s.startsWith("```")) {
    s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }

  let out = "";
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      continue;
    }
    if (ch === "\r") {
      if (s[i + 1] === "\n") i++;
      out += "\\n";
      continue;
    }
    if (ch === "\n") {
      out += "\\n";
      continue;
    }
    if (ch === "\t") {
      out += "\\t";
      continue;
    }
    if (ch === "\\") {
      const next = s[i + 1] || "";
      if (next === "\\") {
        out += "\\\\";
        i++;
        continue;
      }
      if (next === '"' || next === "/" || (next === "u" && /^[0-9a-fA-F]{4}/.test(s.slice(i + 2, i + 6)))) {
        out += "\\" + next;
        i++;
        continue;
      }
      if (next === "b" || next === "f" || next === "n" || next === "r" || next === "t") {
        const rest = s.slice(i + 1);
        if (LATEX_TRICKY_CMDS.test(rest)) {
          out += "\\\\";
          continue;
        }
        out += "\\" + next;
        i++;
        continue;
      }
      out += "\\\\";
      continue;
    }
    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, "$1");
}

export function parseAndValidateCourseJson(rawText) {
  const repaired = repairAiJson(rawText);

  let data;
  try {
    data = JSON.parse(repaired);
  } catch (err) {
    throw new Error(`Invalid JSON syntax: ${err.message}`);
  }

  if (!data || typeof data !== "object") {
    throw new Error("Root JSON must be an object.");
  }
  if (!data.course || typeof data.course.id !== "string" || !data.course.id.trim()) {
    throw new Error('Missing required field "course.id".');
  }
  if (!data.course.title || typeof data.course.title !== "string") {
    throw new Error('Missing required field "course.title".');
  }

  const normalized = {
    schemaVersion: data.schemaVersion || "1.0",
    course: {
      id: data.course.id.trim(),
      title: data.course.title.trim(),
      subtitle: data.course.subtitle || "",
      icon: data.course.icon || "📘",
      accentColor: data.course.accentColor || "#7c5cff",
      language: data.course.language || "de"
    },
    topics: Array.isArray(data.topics) ? data.topics : [],
    learningPath: Array.isArray(data.learningPath) ? data.learningPath : [],
    flashcards: Array.isArray(data.flashcards) ? data.flashcards : [],
    formulas: Array.isArray(data.formulas) ? data.formulas : [],
    examQuestions: Array.isArray(data.examQuestions) ? data.examQuestions : []
  };

  const collections = ["topics", "learningPath", "flashcards", "formulas", "examQuestions"];
  for (const col of collections) {
    for (const [idx, item] of normalized[col].entries()) {
      if (!item || typeof item.id !== "string" || !item.id.trim()) {
        throw new Error(`Item #${idx + 1} in "${col}" is missing a valid string "id".`);
      }
    }
  }

  return normalized;
}

function mergeById(existingArr = [], incomingArr = []) {
  const map = new Map();
  let added = 0;
  let updated = 0;

  for (const item of existingArr) {
    map.set(item.id, item);
  }
  for (const item of incomingArr) {
    if (map.has(item.id)) {
      updated++;
    } else {
      added++;
    }
    map.set(item.id, item);
  }
  return { merged: Array.from(map.values()), added, updated };
}

export function mergeCourseChunk(existingCourse, incomingChunk) {
  if (!existingCourse) {
    const clean = {
      ...incomingChunk,
      topics: [...incomingChunk.topics].sort((a, b) => (a.order ?? 999) - (b.order ?? 999)),
      learningPath: [...incomingChunk.learningPath].sort((a, b) => (a.order ?? 999) - (b.order ?? 999)),
      updatedAt: Date.now()
    };
    return {
      mergedCourse: clean,
      isNew: true,
      summary: {
        topics: { added: clean.topics.length, updated: 0 },
        learningPath: { added: clean.learningPath.length, updated: 0 },
        flashcards: { added: clean.flashcards.length, updated: 0 },
        formulas: { added: clean.formulas.length, updated: 0 },
        examQuestions: { added: clean.examQuestions.length, updated: 0 }
      }
    };
  }

  const topicsRes = mergeById(existingCourse.topics, incomingChunk.topics);
  const pathRes = mergeById(existingCourse.learningPath, incomingChunk.learningPath);
  const cardsRes = mergeById(existingCourse.flashcards, incomingChunk.flashcards);
  const formulasRes = mergeById(existingCourse.formulas, incomingChunk.formulas);
  const examRes = mergeById(existingCourse.examQuestions, incomingChunk.examQuestions);

  topicsRes.merged.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  pathRes.merged.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

  const mergedCourse = {
    schemaVersion: incomingChunk.schemaVersion || existingCourse.schemaVersion || "1.0",
    course: {
      ...existingCourse.course,
      ...incomingChunk.course,
      id: existingCourse.course.id
    },
    topics: topicsRes.merged,
    learningPath: pathRes.merged,
    flashcards: cardsRes.merged,
    formulas: formulasRes.merged,
    examQuestions: examRes.merged,
    updatedAt: Date.now()
  };

  return {
    mergedCourse,
    isNew: false,
    summary: {
      topics: { added: topicsRes.added, updated: topicsRes.updated },
      learningPath: { added: pathRes.added, updated: pathRes.updated },
      flashcards: { added: cardsRes.added, updated: cardsRes.updated },
      formulas: { added: formulasRes.added, updated: formulasRes.updated },
      examQuestions: { added: examRes.added, updated: examRes.updated }
    }
  };
}
