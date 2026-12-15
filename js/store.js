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

export const RARITY_TIERS = ["common", "uncommon", "rare", "epic", "legendary"];
export const RARITY_META = {
  common: { label: "Common", icon: "⚪", color: "#ffffff" },
  uncommon: { label: "Uncommon", icon: "🟢", color: "#1eff00" },
  rare: { label: "Rare", icon: "🔵", color: "#0070dd" },
  epic: { label: "Epic", icon: "🟣", color: "#a335ee" },
  legendary: { label: "Legendary", icon: "🟠", color: "#ff8000" }
};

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
    klausurFlags: {},
    resetAt: { _global: 0 },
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

  const lGlobalReset = local.resetAt?._global || 0;
  const rGlobalReset = remote.resetAt?._global || 0;
  if (lGlobalReset > rGlobalReset) return local;
  if (rGlobalReset > lGlobalReset) return remote;

  const resetAt = { _global: lGlobalReset, ...(local.resetAt || {}) };
  for (const [cid, ts] of Object.entries(remote.resetAt || {})) {
    if (cid !== "_global") resetAt[cid] = Math.max(resetAt[cid] || 0, ts || 0);
  }

  const allCids = new Set([
    ...Object.keys(local.completedNodes || {}),
    ...Object.keys(remote.completedNodes || {}),
    ...Object.keys(local.flashcards || {}),
    ...Object.keys(remote.flashcards || {}),
    ...Object.keys(local.topicStats || {}),
    ...Object.keys(remote.topicStats || {})
  ]);

  const completedNodes = {};
  const flashcards = {};
  const topicStats = {};

  for (const cid of allCids) {
    const lCourseReset = local.resetAt?.[cid] || 0;
    const rCourseReset = remote.resetAt?.[cid] || 0;
    const maxReset = resetAt[cid] || 0;
    const useLocal = lCourseReset >= maxReset;
    const useRemote = rCourseReset >= maxReset;

    completedNodes[cid] = {};
    if (useLocal) Object.assign(completedNodes[cid], local.completedNodes?.[cid] || {});
    if (useRemote) {
      for (const [nid, ts] of Object.entries(remote.completedNodes?.[cid] || {})) {
        if ((ts || 0) >= maxReset) {
          completedNodes[cid][nid] = Math.max(completedNodes[cid][nid] || 0, ts || 0);
        }
      }
    }

    flashcards[cid] = {};
    if (useLocal) Object.assign(flashcards[cid], local.flashcards?.[cid] || {});
    if (useRemote) {
      for (const [fcId, rCard] of Object.entries(remote.flashcards?.[cid] || {})) {
        if ((rCard?.lastReviewed || 0) >= maxReset) {
          const lCard = flashcards[cid][fcId];
          if (!lCard || (rCard?.lastReviewed || 0) >= (lCard?.lastReviewed || 0)) {
            flashcards[cid][fcId] = rCard;
          }
        }
      }
    }

    topicStats[cid] = {};
    if (useLocal) Object.assign(topicStats[cid], local.topicStats?.[cid] || {});
    if (useRemote) {
      for (const [tid, rStat] of Object.entries(remote.topicStats?.[cid] || {})) {
        const lStat = topicStats[cid][tid];
        if (!lStat || (rStat?.total || 0) >= (lStat?.total || 0)) {
          topicStats[cid][tid] = rStat;
        }
      }
    }
  }

  const examMap = new Map();
  for (const e of local.examHistory || []) {
    if ((e.date || 0) >= (resetAt[e.courseId] || 0)) examMap.set(e.id, e);
  }
  for (const e of remote.examHistory || []) {
    if ((e.date || 0) >= (resetAt[e.courseId] || 0) && !examMap.has(e.id)) examMap.set(e.id, e);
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

  const klausurFlags = { ...(local.klausurFlags || {}) };
  const preferRemoteFlags = (remote.updatedAt || 0) > (local.updatedAt || 0);
  for (const [cid, rMap] of Object.entries(remote.klausurFlags || {})) {
    klausurFlags[cid] = preferRemoteFlags
      ? { ...(klausurFlags[cid] || {}), ...(rMap || {}) }
      : { ...(rMap || {}), ...(klausurFlags[cid] || {}) };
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
    klausurFlags,
    resetAt,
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
    this.lastXpEvent = null;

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

  awardXp(amount) {
    const pts = Math.max(0, Math.round(amount || 0));
    const prevXp = this.progress.xp || 0;
    const newXp = prevXp + pts;
    this.progress.xp = newXp;
    if (pts > 0) {
      this.lastXpEvent = { amount: pts, prevXp, newXp, at: Date.now() };
      this.emit("xp");
    }
    return pts;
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
    await pushProgressCloud(this.progress, true);

    this.emit("user");
    return { localCount: Object.keys(this.courses).length };
  }

  touchProgress(scheduleCloud = true, emitRender = true, immediateCloud = false, replaceCloud = false) {
    this.progress.updatedAt = Date.now();
    this.saveLocal();
    if (emitRender) this.emit("user");
    if (scheduleCloud) {
      clearTimeout(this.syncTimer);
      if (immediateCloud) {
        this.syncTimer = null;
        pushProgressCloud(this.progress, replaceCloud).catch(console.warn);
      } else {
        this.syncTimer = setTimeout(() => {
          this.syncTimer = null;
          pushProgressCloud(this.progress, replaceCloud).catch(console.warn);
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

  upsertCourse(courseObj, reason = "user") {
    const id = courseObj.course.id;
    if (this.progress.deletedCourses?.[id]) {
      delete this.progress.deletedCourses[id];
    }
    this.courses[id] = courseObj;
    this.saveLocal();
    pushCourseCloud(courseObj).catch(console.warn);
    this.emit(reason);
  }

  updateCourseMeta(courseId, metaPatch) {
    const c = this.courses[courseId];
    if (!c) return;
    this.upsertCourse({
      ...c,
      course: { ...c.course, ...metaPatch, id: courseId },
      updatedAt: Date.now()
    });
  }

  renameTopic(courseId, topicId, newTitle, newDesc) {
    const c = this.courses[courseId];
    if (!c) return;
    const topics = (c.topics || []).map((tp) =>
      tp.id === topicId
        ? { ...tp, title: newTitle.trim() || tp.title, description: newDesc !== undefined ? newDesc.trim() : tp.description }
        : tp
    );
    this.upsertCourse({ ...c, topics, updatedAt: Date.now() });
  }

  moveTopicOrder(courseId, topicId, delta) {
    const c = this.courses[courseId];
    if (!c) return;
    const sorted = [...(c.topics || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    const idx = sorted.findIndex((tp) => tp.id === topicId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= sorted.length) return;
    [sorted[idx], sorted[target]] = [sorted[target], sorted[idx]];
    const reindexed = sorted.map((tp, i) => ({ ...tp, order: i + 1 }));
    this.upsertCourse({ ...c, topics: reindexed, updatedAt: Date.now() });
  }

  renamePathNode(courseId, nodeId, newTitle) {
    const c = this.courses[courseId];
    if (!c) return;
    const learningPath = (c.learningPath || []).map((n) =>
      n.id === nodeId ? { ...n, title: newTitle.trim() || n.title } : n
    );
    this.upsertCourse({ ...c, learningPath, updatedAt: Date.now() });
  }

  movePathNodeOrder(courseId, nodeId, delta) {
    const c = this.courses[courseId];
    if (!c) return;
    const targetNode = (c.learningPath || []).find((n) => n.id === nodeId);
    if (!targetNode) return;
    const inTopic = (c.learningPath || [])
      .filter((n) => n.topicId === targetNode.topicId)
      .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    const idx = inTopic.findIndex((n) => n.id === nodeId);
    const swapIdx = idx + delta;
    if (idx < 0 || swapIdx < 0 || swapIdx >= inTopic.length) return;
    [inTopic[idx], inTopic[swapIdx]] = [inTopic[swapIdx], inTopic[idx]];
    const orderMap = new Map(inTopic.map((n, i) => [n.id, i + 1]));
    const learningPath = (c.learningPath || []).map((n) =>
      orderMap.has(n.id) ? { ...n, order: orderMap.get(n.id) } : n
    );
    this.upsertCourse({ ...c, learningPath, updatedAt: Date.now() });
  }

  renameLessonStep(courseId, nodeId, stepIdx, newTitle) {
    const c = this.courses[courseId];
    if (!c) return;
    const learningPath = (c.learningPath || []).map((n) => {
      if (n.id !== nodeId) return n;
      const steps = (n.steps || []).map((s, i) => (i === stepIdx ? { ...s, title: newTitle.trim() || s.title } : s));
      return { ...n, steps };
    });
    this.upsertCourse({ ...c, learningPath, updatedAt: Date.now() });
  }

  updateLessonStep(courseId, nodeId, stepIdx, updatedStep) {
    const c = this.courses[courseId];
    const node = c?.learningPath?.find((item) => item.id === nodeId);
    if (!node?.steps?.[stepIdx]) return false;

    const learningPath = c.learningPath.map((item) => {
      if (item.id !== nodeId) return item;
      const steps = item.steps.map((step, index) =>
        index === stepIdx ? { ...step, ...updatedStep } : step
      );
      return { ...item, steps };
    });
    this.upsertCourse({ ...c, learningPath, updatedAt: Date.now() }, "course-content");
    return true;
  }

  updateFlashcard(courseId, cardId, updatedCard) {
    const c = this.courses[courseId];
    if (!c?.flashcards?.some((card) => card.id === cardId)) return false;

    const flashcards = c.flashcards.map((card) =>
      card.id === cardId ? { ...card, ...updatedCard } : card
    );
    this.upsertCourse({ ...c, flashcards, updatedAt: Date.now() }, "course-content");
    return true;
  }

  setFlashcardIgnored(courseId, cardId, ignored) {
    const c = this.courses[courseId];
    if (!c?.flashcards?.some((card) => card.id === cardId)) return false;

    const flashcards = c.flashcards.map((card) =>
      card.id === cardId ? { ...card, ignored: !!ignored } : card
    );
    this.upsertCourse({ ...c, flashcards, updatedAt: Date.now() }, "course-content");
    return true;
  }

  deletePathNode(courseId, nodeId) {
    const c = this.courses[courseId];
    if (!c) return;
    const learningPath = (c.learningPath || []).filter((n) => n.id !== nodeId);
    if (this.ui.activeNodeId === nodeId) this.ui.activeNodeId = null;
    this.upsertCourse({ ...c, learningPath, updatedAt: Date.now() });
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
    if (this.progress.klausurFlags) delete this.progress.klausurFlags[courseId];
    this.progress.examHistory = (this.progress.examHistory || []).filter((e) => e.courseId !== courseId);
    if (!this.progress.deletedCourses) this.progress.deletedCourses = {};
    this.progress.deletedCourses[courseId] = Date.now();
    if (this.ui.courseId === courseId) {
      this.ui.view = "landing";
      this.ui.courseId = null;
    }
    deleteCourseCloud(courseId).catch(console.warn);
    this.touchProgress(true, true, true, true);
  }

  getItemRarity(courseId, item) {
    if (!item) return "common";
    const val = this.progress.klausurFlags?.[courseId]?.[item.id];
    if (typeof val === "string" && RARITY_TIERS.includes(val)) return val;
    if (val === true) return "legendary";
    if (val === false) return "common";
    if ((item.tags || []).some((tg) => /klausur/i.test(String(tg)))) return "epic";
    return "common";
  }

  setItemRarity(courseId, item, rarity) {
    if (!item) return "common";
    if (!this.progress.klausurFlags) this.progress.klausurFlags = {};
    if (!this.progress.klausurFlags[courseId]) this.progress.klausurFlags[courseId] = {};
    const current = this.getItemRarity(courseId, item);
    const next = current === rarity ? "common" : rarity;
    this.progress.klausurFlags[courseId][item.id] = next;
    this.touchProgress(true, false, false);
    return next;
  }

  cycleItemRarity(courseId, item) {
    const cur = this.getItemRarity(courseId, item);
    const next = RARITY_TIERS[(RARITY_TIERS.indexOf(cur) + 1) % RARITY_TIERS.length];
    if (!this.progress.klausurFlags) this.progress.klausurFlags = {};
    if (!this.progress.klausurFlags[courseId]) this.progress.klausurFlags[courseId] = {};
    this.progress.klausurFlags[courseId][item.id] = next;
    this.touchProgress(true, false, false);
    return next;
  }

  meetsRarity(courseId, item, minRarity) {
    if (!minRarity || minRarity === "all") return true;
    const r = this.getItemRarity(courseId, item);
    return RARITY_TIERS.indexOf(r) >= RARITY_TIERS.indexOf(minRarity);
  }

  isKlausurRelevant(courseId, item) {
    return this.getItemRarity(courseId, item) !== "common";
  }

  resetCourseProgress(courseId, scope = "all") {
    const now = Date.now();
    if (!this.progress.resetAt) this.progress.resetAt = { _global: 0 };
    this.progress.resetAt[courseId] = now;

    if (scope === "path" || scope === "all") {
      if (this.progress.completedNodes) delete this.progress.completedNodes[courseId];
      this.ui.activeNodeId = null;
    }
    if (scope === "cards" || scope === "all") {
      if (this.progress.flashcards) delete this.progress.flashcards[courseId];
    }
    if (scope === "exam" || scope === "all") {
      if (this.progress.topicStats) delete this.progress.topicStats[courseId];
      this.progress.examHistory = (this.progress.examHistory || []).filter((e) => e.courseId !== courseId);
    }
    this.touchProgress(true, true, true, true);
  }

  resetAllProgress() {
    const now = Date.now();
    const keepLang = this.progress.lang;
    const keepDeleted = this.progress.deletedCourses || {};
    const keepFlags = this.progress.klausurFlags || {};
    this.progress = {
      ...defaultProgress(),
      lang: keepLang,
      deletedCourses: keepDeleted,
      klausurFlags: keepFlags,
      resetAt: { _global: now },
      updatedAt: now
    };
    this.ui.activeNodeId = null;
    this.touchProgress(true, true, true, true);
  }

  completePathNode(courseId, nodeId, xpGain = 50) {
    if (!this.progress.completedNodes) this.progress.completedNodes = {};
    if (!this.progress.completedNodes[courseId]) this.progress.completedNodes[courseId] = {};
    const alreadyDone = !!this.progress.completedNodes[courseId][nodeId];
    this.progress.completedNodes[courseId][nodeId] = Date.now();
    const earned = alreadyDone ? Math.round(xpGain * 0.4) : xpGain;
    this.awardXp(earned);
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
    this.awardXp(pts);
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
      this.awardXp(15);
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
    this.awardXp(xpGain);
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
