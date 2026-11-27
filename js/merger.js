/**
 * Validates incoming course JSON (full or partial chunk) and merges it
 * deterministically into an existing course without losing user progress.
 */

export function parseAndValidateCourseJson(rawText) {
  let cleaned = rawText.trim();
  // Strip accidental markdown fences if an AI includes them
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }

  let data;
  try {
    data = JSON.parse(cleaned);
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

  // Validate IDs on every collection item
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
