import {
  initFirebaseSync,
  pushProgressCloud,
  pushCourseCloud,
  deleteCourseCloud,
  pullAllCloudOnce
} from "./firebase-sync.js";
import { reviewCard } from "./srs.js";

const LOCAL_COURSES_KEY = "sf_courses_v1";
const LOCAL_PROGRESS_KEY = "sf_progress_v1";

function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function defaultProgress() {
  return {
    lang: "en",
    xp: 0,
    completedNodes: {},
    flashcards: {},
    topicStats: {},
    examHistory: [],
    daily: {},
    deletedCourses: {},
    updatedAt: 0
  };
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function mergeProgress(localRaw, remoteRaw) {
  const local = { ...defaultProgress(), ...(localRaw || {}) };
  const remote = { ...defaultProgress(), ...(remoteRaw || {}) };

  const completedNodes = { ...(local.completedNodes || {}) };
  for (const [cid, rMap] of Object.entries(remote.completedNodes || {})) {
    completedNodes[cid] = { ...(completedNodes[cid] || {}) };
    for (const [nid, ts] of Object.entries(rMap || {})) {
      completedNodes[cid][nid] = Math.max(completedNodes[cid][nid] || 0, ts || 0);
    }
  }

  const flashcards = { ...(local.flashcards || {}) };
  for (const [cid, rMap] of Object.entries(remote.flashcards || {})) {
    flashcards[cid] = { ...(flashcards[cid] || {}) };
    for (const [fcId, rCard] of Object.entries(rMap || {})) {
      const lCard = flashcards[cid][fcId];
      if (!lCard || (rCard?.lastReviewed || 0) >= (lCard?.lastReviewed || 0)) {
        flashcards[cid][fcId] = rCard;
      }
    }
  }

  const topicStats = { ...(local.topicStats || {}) };
  for (const [cid, rMap] of Object.entries(remote.topicStats || {})) {
    topicStats[cid] = { ...(topicStats[cid] || {}) };
    for (const [tid, rStat] of Object.entries(rMap || {})) {
      const lStat = topicStats[cid][tid];
      if (!lStat || (rStat?.total || 0) >= (lStat?.total || 0)) {
        topicStats[cid][tid] = rStat;
      }
    }
  }

  const examMap = new Map();
  for (const e of local.examHistory || []) examMap.set(e.id, e);
  for (const e of remote.examHistory || []) {
    if (!examMap.has(e.id)) examMap.set(e.id, e);
  }
  const examHistory = Array.from(examMap.values()).sort((a, b) => (a.date || 0) - (b.date || 0));

  const daily = { ...(local.daily || {}) };
  for (const [day, rd] of Object.entries(remote.daily || {})) {
    const ld = daily[day];
    if (!ld) {
      daily[day] = rd;
    } else {
      daily[day] = {
        xp: Math.max(ld.xp || 0, rd.xp || 0),
        minutes: Math.max(ld.minutes || 0, rd.minutes || 0),
        reviews: Math.max(ld.reviews || 0, rd.reviews || 0),
        answered: Math.max(ld.answered || 0, rd.answered || 0),
        byMode: {
          path: Math.max(ld.byMode?.path || 0, rd.byMode?.path || 0),
          cards: Math.max(ld.byMode?.cards || 0, rd.byMode?.cards || 0),
          formulas: Math.max(ld.byMode?.formulas || 0, rd.byMode?.formulas || 0),
          exam: Math.max(ld.byMode?.exam || 0, rd.byMode?.exam || 0)
        }
      };
    }
  }

  const deletedCourses = { ...(local.deletedCourses || {}) };
  for (const [cid, ts] of Object.entries(remote.deletedCourses || {})) {
    deletedCourses[cid] = Math.max(deletedCourses[cid] || 0, ts || 0);
  }

  const preferRemoteLang = (remote.updatedAt || 0) > (local.updatedAt || 0);
  return {
    lang: preferRemoteLang ? (remote.lang || local.lang) : (local.lang || remote.lang),
    xp: Math.max(local.xp || 0, remote.xp || 0),
    completedNodes,
    flashcards,
    topicStats,
    examHistory,
    daily,
    deletedCourses,
    updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0)
  };
}

class Store {
  constructor() {
    this.courses = this.loadLocal(LOCAL_COURSES_KEY, {});
    this.progress = { ...defaultProgress(), ...this.loadLocal(LOCAL_PROGRESS_KEY, {}) };
    this.ui = {
      view: "landing",
      courseId: null,
      tab: "path",
      activeNodeId: null
    };
    this.listeners = new Set();
    this.syncTimer = null;
    this.initialCourseSyncDone = false;
    this.initialProgressSyncDone = false;

    window.addEventListener("pagehide", () => {
      if (this.syncTimer) {
        clearTimeout(this.syncTimer);
        this.syncTimer = null;
        pushProgressCloud(this.progress).catch(() => {});
      }
    });
  }

  loadLocal(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  saveLocal() {
    try {
      localStorage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify(this.progress));
    } catch (err) {
      console.warn("Could not save progress to localStorage:", err);
    }
    try {
      localStorage.setItem(LOCAL_COURSES_KEY, JSON.stringify(this.courses));
    } catch (err) {
      console.warn("Could not save courses to localStorage:", err);
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(reason = "user") {
    for (const fn of this.listeners) fn(this, reason);
  }

  applyRemoteCourses(remoteCourses) {
    let changed = false;
    const deletedMap = this.progress.deletedCourses || {};

    for (const [id, rc] of Object.entries(remoteCourses)) {
      const delAt = deletedMap[id] || 0;
      if (delAt > (rc.updatedAt || 0)) continue;
      if (!this.courses[id] || (rc.updatedAt || 0) > (this.courses[id].updatedAt || 0)) {
        this.courses[id] = rc;
        changed = true;
      }
    }

    if (!this.initialCourseSyncDone) {
      this.initialCourseSyncDone = true;
      for (const [id, lc] of Object.entries(this.courses)) {
        if (!remoteCourses[id] || (lc.updatedAt || 0) > (remoteCourses[id].updatedAt || 0)) {
          pushCourseCloud(lc).catch(console.warn);
        }
      }
    }

    if (changed) {
      this.saveLocal();
      this.emit("cloud");
    }
  }

  async initCloud(onAuthUiUpdate) {
    await initFirebaseSync({
      onAuthChange: (user) => {
        this.initialCourseSyncDone = false;
        this.initialProgressSyncDone = false;
        onAuthUiUpdate?.(user);
        this.emit("cloud");
      },
      onSyncError: () => {
        onAuthUiUpdate?.();
      },
      onRemoteProgress: (remote) => {
        const merged = mergeProgress(this.progress, remote);
        const changed = !deepEqual(merged, this.progress);

        if (changed) {
          this.progress = merged;
          for (const [cid, delAt] of Object.entries(this.progress.deletedCourses || {})) {
            if (this.courses[cid] && delAt > (this.courses[cid].updatedAt || 0)) {
              delete this.courses[cid];
            }
          }
          this.saveLocal();
          this.emit("cloud");
        }

        if (!this.initialProgressSyncDone) {
          this.initialProgressSyncDone = true;
          const normalizedRemote = { ...defaultProgress(), ...remote };
          if (!deepEqual(merged, normalizedRemote)) {
            pushProgressCloud(this.progress).catch(console.warn);
          }
        }
      },
      onRemoteEmptyProgress: () => {
        this.initialProgressSyncDone = true;
        if (this.progress.xp > 0 || Object.keys(this.progress.daily).length > 0 || Object.keys(this.courses).length > 0) {
          pushProgressCloud(this.progress).catch(console.warn);
        }
        for (const c of Object.values(this.courses)) {
          pushCourseCloud(c).catch(console.warn);
        }
      },
      onRemoteCourses: (remoteCourses) => {
        this.applyRemoteCourses(remoteCourses);
        onAuthUiUpdate?.();
      }
    });
  }

  async forcePushAll() {
    this.progress.updatedAt = Math.max(this.progress.updatedAt || 0, Date.now());
    this.saveLocal();
    const remote = await pullAllCloudOnce();

    this.initialCourseSyncDone = false;
    this.applyRemoteCourses(remote.courses);
    for (const c of Object.values(this.courses)) {
      const rc = remote.courses[c.course.id];
      if (!rc || (c.updatedAt || 0) >= (rc.updatedAt || 0)) {
        await pushCourseCloud(c);
      }
    }

    if (remote.progress) {
      this.progress = mergeProgress(this.progress, remote.progress);
      this.saveLocal();
    }
    await pushProgressCloud(this.progress);

    this.emit("user");
    return { localCount: Object.keys(this.courses).length };
  }

  touchProgress(scheduleCloud = true, emitRender = true, immediateCloud = false) {
    this.progress.updatedAt = Date.now();
    this.saveLocal();
    if (emitRender) this.emit("user");
    if (scheduleCloud) {
      clearTimeout(this.syncTimer);
      if (immediateCloud) {
        this.syncTimer = null;
        pushProgressCloud(this.progress).catch(console.warn);
      } else {
        this.syncTimer = setTimeout(() => {
          this.syncTimer = null;
          pushProgressCloud(this.progress).catch(console.warn);
        }, 400);
      }
    }
  }

  ensureToday() {
    const k = todayKey();
    if (!this.progress.daily) this.progress.daily = {};
    if (!this.progress.daily[k]) {
      this.progress.daily[k] = {
        xp: 0,
        minutes: 0,
        reviews: 0,
        answered: 0,
        byMode: { path: 0, cards: 0, formulas: 0, exam: 0 }
      };
    } else if (!this.progress.daily[k].byMode) {
      this.progress.daily[k].byMode = { path: 0, cards: 0, formulas: 0, exam: 0 };
    }
    return this.progress.daily[k];
  }

  logStudyMinute(mode) {
    const d = this.ensureToday();
    d.minutes = (d.minutes || 0) + 1;
    if (d.byMode && mode in d.byMode) d.byMode[mode] = (d.byMode[mode] || 0) + 1;
    this.touchProgress(true, false, false);
  }

  setLanguage(lang) {
    this.progress.lang = lang;
    this.touchProgress(true, true, false);
  }

  upsertCourse(courseObj) {
    const id = courseObj.course.id;
    if (this.progress.deletedCourses?.[id]) {
      delete this.progress.deletedCourses[id];
    }
    this.courses[id] = courseObj;
    this.saveLocal();
    pushCourseCloud(courseObj).catch(console.warn);
    this.emit("user");
  }

  removeTopicFromCourse(courseId, topicId) {
    const c = this.courses[courseId];
    if (!c) return;
    const updated = {
      ...c,
      topics: (c.topics || []).filter((tp) => tp.id !== topicId),
      learningPath: (c.learningPath || []).filter((n) => n.topicId !== topicId),
      flashcards: (c.flashcards || []).filter((f) => f.topicId !== topicId),
      formulas: (c.formulas || []).filter((f) => f.topicId !== topicId),
      examQuestions: (c.examQuestions || []).filter((q) => q.topicId !== topicId),
      updatedAt: Date.now()
    };
    this.upsertCourse(updated);
  }

  moveTopicToCourse(fromCourseId, topicId, toCourseId) {
    const src = this.courses[fromCourseId];
    const dst = this.courses[toCourseId];
    if (!src || !dst || fromCourseId === toCourseId) return;

    const topic = (src.topics || []).find((tp) => tp.id === topicId);
    if (!topic) return;

    const tag = Date.now().toString(36).slice(-4);
    const dstTopicIds = new Set((dst.topics || []).map((tp) => tp.id));
    const newTopicId = dstTopicIds.has(topicId) ? `${topicId}-${tag}` : topicId;
    const nextOrder = (dst.topics || []).reduce((m, tp) => Math.max(m, tp.order || 0), 0) + 1;

    const safeItem = (item, existingArr) => {
      const ids = new Set((existingArr || []).map((x) => x.id));
      const newId = ids.has(item.id) ? `${item.id}-${tag}` : item.id;
      return { ...item, id: newId, topicId: newTopicId };
    };

    const movedTopic = { ...topic, id: newTopicId, order: nextOrder };
    const movedNodes = (src.learningPath || [])
      .filter((n) => n.topicId === topicId)
      .map((n, i) => ({ ...safeItem(n, dst.learningPath), order: (dst.learningPath?.length || 0) + i + 1 }));
    const movedCards = (src.flashcards || []).filter((f) => f.topicId === topicId).map((f) => safeItem(f, dst.flashcards));
    const movedFormulas = (src.formulas || []).filter((f) => f.topicId === topicId).map((f) => safeItem(f, dst.formulas));
    const movedExams = (src.examQuestions || []).filter((q) => q.topicId === topicId).map((q) => safeItem(q, dst.examQuestions));

    const updatedDst = {
      ...dst,
      topics: [...(dst.topics || []), movedTopic],
      learningPath: [...(dst.learningPath || []), ...movedNodes],
      flashcards: [...(dst.flashcards || []), ...movedCards],
      formulas: [...(dst.formulas || []), ...movedFormulas],
      examQuestions: [...(dst.examQuestions || []), ...movedExams],
      updatedAt: Date.now()
    };

    this.upsertCourse(updatedDst);
    this.removeTopicFromCourse(fromCourseId, topicId);
  }

  deleteCourse(courseId) {
    delete this.courses[courseId];
    delete this.progress.completedNodes[courseId];
    delete this.progress.flashcards[courseId];
    delete this.progress.topicStats[courseId];
    this.progress.examHistory = (this.progress.examHistory || []).filter((e) => e.courseId !== courseId);
    if (!this.progress.deletedCourses) this.progress.deletedCourses = {};
    this.progress.deletedCourses[courseId] = Date.now();
    if (this.ui.courseId === courseId) {
      this.ui.view = "landing";
      this.ui.courseId = null;
    }
    deleteCourseCloud(courseId).catch(console.warn);
    this.touchProgress(true, true, true);
  }

  completePathNode(courseId, nodeId, xpGain = 50) {
    if (!this.progress.completedNodes) this.progress.completedNodes = {};
    if (!this.progress.completedNodes[courseId]) this.progress.completedNodes[courseId] = {};
    const alreadyDone = !!this.progress.completedNodes[courseId][nodeId];
    this.progress.completedNodes[courseId][nodeId] = Date.now();
    const earned = alreadyDone ? Math.round(xpGain * 0.4) : xpGain;
    this.progress.xp = (this.progress.xp || 0) + earned;
    const d = this.ensureToday();
    d.xp = (d.xp || 0) + earned;
    d.byMode.path = (d.byMode.path || 0) + 1;
    this.touchProgress(true, false, true);
    return earned;
  }

  recordFlashcardReview(courseId, cardId, rating) {
    if (!this.progress.flashcards) this.progress.flashcards = {};
    if (!this.progress.flashcards[courseId]) this.progress.flashcards[courseId] = {};
    const prev = this.progress.flashcards[courseId][cardId];
    this.progress.flashcards[courseId][cardId] = reviewCard(prev, rating);
    const d = this.ensureToday();
    d.reviews = (d.reviews || 0) + 1;
    const pts = rating >= 3 ? 10 : 5;
    d.xp = (d.xp || 0) + pts;
    d.byMode.cards = (d.byMode.cards || 0) + 1;
    this.progress.xp = (this.progress.xp || 0) + pts;
    this.touchProgress(true, false, false);
  }

  recordQuestionOutcome(courseId, topicId, isCorrect) {
    if (!this.progress.topicStats) this.progress.topicStats = {};
    if (!this.progress.topicStats[courseId]) this.progress.topicStats[courseId] = {};
    if (!this.progress.topicStats[courseId][topicId]) {
      this.progress.topicStats[courseId][topicId] = { correct: 0, total: 0 };
    }
    this.progress.topicStats[courseId][topicId].total += 1;
    if (isCorrect) this.progress.topicStats[courseId][topicId].correct += 1;
    const d = this.ensureToday();
    d.answered = (d.answered || 0) + 1;
    if (isCorrect) {
      d.xp = (d.xp || 0) + 15;
      this.progress.xp = (this.progress.xp || 0) + 15;
    }
    this.touchProgress(true, false, false);
  }

  recordExamResult(courseId, mode, earned, total, durationSec) {
    const pct = total > 0 ? Math.round((earned / total) * 100) : 0;
    const entry = {
      id: `res-${Date.now()}`,
      courseId,
      date: Date.now(),
      mode,
      earned,
      total,
      pct,
      durationSec
    };
    if (!this.progress.examHistory) this.progress.examHistory = [];
    this.progress.examHistory.push(entry);
    const d = this.ensureToday();
    const xpGain = Math.round(earned * 5);
    d.xp = (d.xp || 0) + xpGain;
    d.byMode.exam = (d.byMode.exam || 0) + 1;
    this.progress.xp = (this.progress.xp || 0) + xpGain;
    this.touchProgress(true, false, true);
    return entry.id;
  }

  updateExamResult(resultId, earned, total) {
    const entry = (this.progress.examHistory || []).find((e) => e.id === resultId);
    if (!entry) return;
    entry.earned = earned;
    entry.total = total;
    entry.pct = total > 0 ? Math.round((earned / total) * 100) : 0;
    this.touchProgress(true, false, true);
  }

  getStreakDays() {
    let streak = 0;
    const cursor = new Date();
    if (!this.progress.daily?.[todayKey(cursor)]) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (true) {
      const k = todayKey(cursor);
      const entry = this.progress.daily?.[k];
      if (entry && (entry.xp > 0 || entry.minutes > 0 || entry.reviews > 0 || entry.answered > 0)) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  getDueCardsCount(courseId) {
    const course = this.courses[courseId];
    if (!course) return 0;
    const now = Date.now();
    const cardMap = this.progress.flashcards?.[courseId] || {};
    return (course.flashcards || []).filter((c) => {
      const s = cardMap[c.id];
      return !s || (s.due || 0) <= now;
    }).length;
  }
}

export const store = new Store();
