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
        this.initialProgressSyncDone = false;
        onAuthUiUpdate?.(user);
        this.emit();
      },
      onSyncError: () => {
        onAuthUiUpdate?.();
      },
      onRemoteProgress: (remote) => {
        const beforeJson = JSON.stringify(this.progress);
        const merged = mergeProgress(this.progress, remote);
        const changed = JSON.stringify(merged) !== beforeJson;

        if (changed) {
          this.progress = merged;
          for (const [cid, delAt] of Object.entries(this.progress.deletedCourses || {})) {
            if (this.courses[cid] && delAt > (this.courses[cid].updatedAt || 0)) {
              delete this.courses[cid];
            }
          }
          this.saveLocal();
          this.emit();
        }

        if (!this.initialProgressSyncDone) {
          this.initialProgressSyncDone = true;
          const remoteJson = JSON.stringify({ ...defaultProgress(), ...remote });
          if (JSON.stringify(merged) !== remoteJson) {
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

    this.emit();
    return { localCount: Object.keys(this.courses).length };
  }

  touchProgress(scheduleCloud = true, emitRender = true, immediateCloud = false) {
    this.progress.updatedAt = Date.now();
    this.saveLocal();
    if (emitRender) this.emit();
    if (scheduleCloud) {
      clearTimeout(this.syncTimer);
      if (immediateCloud) {
        this.syncTimer = null;
        pushProgressCloud(this.progress).catch(console.warn);
      } else
