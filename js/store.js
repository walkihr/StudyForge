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
    localStorage.setItem(LOCAL_COURSES_KEY, JSON.stringify(this.courses));
    localStorage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify(this.progress));
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this);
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

    // Upload any local-only courses automatically on first sync after sign-in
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
      this.emit();
    }
  }

  async initCloud(onAuthUiUpdate) {
    await initFirebaseSync({
      onAuthChange: (user) => {
        this.initialCourseSyncDone = false;
        onAuthUiUpdate?.(user);
        this.emit();
      },
      onSyncError: () => {
        onAuthUiUpdate?.();
      },
      onRemoteProgress: (remote) => {
        if ((remote?.updatedAt || 0) > (this.progress.updatedAt || 0)) {
          this.progress = { ...defaultProgress(), ...remote };
          // Remove locally cached courses that were deleted on another device
          for (const [cid, delAt] of Object.entries(this.progress.deletedCourses || {})) {
            if (this.courses[cid] && delAt > (this.courses[cid].updatedAt || 0)) {
              delete this.courses[cid];
            }
          }
          this.saveLocal();
          this.emit();
        }
      },
      onRemoteEmptyProgress: () => {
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

    // Merge remote courses in, push local-only/newer courses up
    this.initialCourseSyncDone = false;
    this.applyRemoteCourses(remote.courses);
    for (const c of Object.values(this.courses)) {
      const rc = remote.courses[c.course.id];
      if (!rc || (c.updatedAt || 0) >= (rc.updatedAt || 0)) {
        await pushCourseCloud(c);
      }
    }

    if (remote.progress && (remote.progress.updatedAt || 0) > (this.progress.updatedAt || 0)) {
      this.progress = { ...defaultProgress(), ...remote.progress };
      this.saveLocal();
    } else {
      await pushProgressCloud(this.progress);
    }

    this.emit();
    return { localCount: Object.keys(this.courses).length };
  }

  touchProgress(scheduleCloud = true, emitRender = true) {
    this.progress.updatedAt = Date.now();
    this.saveLocal();
    if (emitRender) this.emit();
    if (scheduleCloud) {
      clearTimeout(this.syncTimer);
      this.syncTimer = setTimeout(() => {
        pushProgressCloud(this.progress).catch(console.warn);
      }, 600);
    }
  }

  ensureToday() {
    const k = todayKey();
    if (!this.progress.daily[k]) {
      this.progress.daily[k] = {
        xp: 0,
        minutes: 0,
        reviews: 0,
        answered: 0,
        byMode: { path: 0, cards: 0, formulas: 0, exam: 0 }
      };
    }
    return this.progress.daily[k];
  }

  logStudyMinute(mode) {
    const d = this.ensureToday();
    d.minutes += 1;
    if (d.byMode && mode in d.byMode) d.byMode[mode] += 1;
    this.touchProgress(true, false);
  }

  setLanguage(lang) {
    this.progress.lang = lang;
    this.touchProgress(true, true);
  }

  upsertCourse(courseObj) {
    const id = courseObj.course.id;
    if (this.progress.deletedCourses?.[id]) {
      delete this.progress.deletedCourses[id];
    }
    this.courses[id] = courseObj;
    this.saveLocal();
    pushCourseCloud(courseObj).catch(console.warn);
    this.emit();
  }

  deleteCourse(courseId) {
    delete this.courses[courseId];
    delete this.progress.completedNodes[courseId];
    delete this.progress.flashcards[courseId];
    delete this.progress.topicStats[courseId];
    this.progress.examHistory = this.progress.examHistory.filter((e) => e.courseId !== courseId);
    if (!this.progress.deletedCourses) this.progress.deletedCourses = {};
    this.progress.deletedCourses[courseId] = Date.now();
    if (this.ui.courseId === courseId) {
      this.ui.view = "landing";
      this.ui.courseId = null;
    }
    deleteCourseCloud(courseId).catch(console.warn);
    this.touchProgress(true, true);
  }

  completePathNode(courseId, nodeId, xpGain = 50) {
    if (!this.progress.completedNodes[courseId]) this.progress.completedNodes[courseId] = {};
    const alreadyDone = !!this.progress.completedNodes[courseId][nodeId];
    this.progress.completedNodes[courseId][nodeId] = Date.now();
    const earned = alreadyDone ? Math.round(xpGain * 0.4) : xpGain;
    this.progress.xp += earned;
    const d = this.ensureToday();
    d.xp += earned;
    d.byMode.path = (d.byMode.path || 0) + 1;
    this.touchProgress(true, false);
    return earned;
  }

  recordFlashcardReview(courseId, cardId, rating) {
    if (!this.progress.flashcards[courseId]) this.progress.flashcards[courseId] = {};
    const prev = this.progress.flashcards[courseId][cardId];
    this.progress.flashcards[courseId][cardId] = reviewCard(prev, rating);
    const d = this.ensureToday();
    d.reviews += 1;
    d.xp += rating >= 3 ? 10 : 5;
    d.byMode.cards = (d.byMode.cards || 0) + 1;
    this.progress.xp += rating >= 3 ? 10 : 5;
    this.touchProgress(true, false);
  }

  recordQuestionOutcome(courseId, topicId, isCorrect) {
    if (!this.progress.topicStats[courseId]) this.progress.topicStats[courseId] = {};
    if (!this.progress.topicStats[courseId][topicId]) {
      this.progress.topicStats[courseId][topicId] = { correct: 0, total: 0 };
    }
    this.progress.topicStats[courseId][topicId].total += 1;
    if (isCorrect) this.progress.topicStats[courseId][topicId].correct += 1;
    const d = this.ensureToday();
    d.answered += 1;
    if (isCorrect) {
      d.xp += 15;
      this.progress.xp += 15;
    }
    this.touchProgress(true, false);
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
    this.progress.examHistory.push(entry);
    const d = this.ensureToday();
    d.xp += Math.round(earned * 5);
    d.byMode.exam = (d.byMode.exam || 0) + 1;
    this.progress.xp += Math.round(earned * 5);
    this.touchProgress(true, false);
    return entry.id;
  }

  updateExamResult(resultId, earned, total) {
    const entry = this.progress.examHistory.find((e) => e.id === resultId);
    if (!entry) return;
    entry.earned = earned;
    entry.total = total;
    entry.pct = total > 0 ? Math.round((earned / total) * 100) : 0;
    this.touchProgress(true, false);
  }

  getStreakDays() {
    let streak = 0;
    const cursor = new Date();
    if (!this.progress.daily[todayKey(cursor)]) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (true) {
      const k = todayKey(cursor);
      const entry = this.progress.daily[k];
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
    const cardMap = this.progress.flashcards[courseId] || {};
    return (course.flashcards || []).filter((c) => {
      const s = cardMap[c.id];
      return !s || (s.due || 0) <= now;
    }).length;
  }
}

export const store = new Store();
