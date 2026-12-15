import { DEFAULT_FIREBASE_CONFIG } from "./firebase-config.js";

const CONFIG_STORAGE_KEY = "sf_firebase_config";
const SDK_BASE = "https://www.gstatic.com/firebasejs/13.4.0";

let fb = null;
let onSyncCallback = null;
let isAuthChecked = false;

export const syncDiag = {
  lastSyncAt: null,
  lastError: null,
  cloudCourseIds: []
};

export function parseLooseFirebaseConfig(raw) {
  const txt = (raw || "").trim();
  try {
    return JSON.parse(txt);
  } catch {
    const objMatch = txt.match(/\{[\s\S]*\}/);
    if (!objMatch) throw new Error("Invalid Firebase config format.");
    const jsonified = objMatch[0]
      .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
      .replace(/'/g, '"')
      .replace(/,\s*}/g, "}");
    return JSON.parse(jsonified);
  }
}

export function getSavedFirebaseConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.apiKey && parsed?.projectId) return parsed;
    }
  } catch {}
  if (DEFAULT_FIREBASE_CONFIG?.apiKey && DEFAULT_FIREBASE_CONFIG?.projectId) {
    return DEFAULT_FIREBASE_CONFIG;
  }
  return null;
}

export function saveFirebaseConfig(configObj) {
  if (!configObj?.apiKey || !configObj?.projectId) {
    throw new Error("Config must include apiKey and projectId.");
  }
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(configObj));
}

export function getSyncStatus() {
  const cfg = getSavedFirebaseConfig();
  if (!fb) return { configured: !!cfg, user: null, isAuthChecked, diag: syncDiag };
  return { configured: true, user: fb.user || null, isAuthChecked, diag: syncDiag };
}

export async function initFirebaseSync(callbacks) {
  if (callbacks && Object.keys(callbacks).length > 0) {
    onSyncCallback = callbacks;
  }
  const cfg = getSavedFirebaseConfig();
  if (!cfg) {
    isAuthChecked = true;
    return false;
  }
  if (fb) return true;

  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import(`${SDK_BASE}/firebase-app.js`),
      import(`${SDK_BASE}/firebase-auth.js`),
      import(`${SDK_BASE}/firebase-firestore.js`)
    ]);

    const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(cfg);
    const auth = authMod.getAuth(app);
    const db = fsMod.getFirestore(app);

    fb = { app, auth, db, mods: { authMod, fsMod }, user: null, unsubProgress: null, unsubCourses: null };

    authMod.onAuthStateChanged(auth, (user) => {
      isAuthChecked = true;
      fb.user = user;
      syncDiag.lastError = null;
      syncDiag.cloudCourseIds = [];
      cleanupListeners();
      if (user) {
        attachRealtimeListeners(user.uid);
      }
      onSyncCallback?.onAuthChange?.(user);
    });

    return true;
  } catch (err) {
    isAuthChecked = true;
    syncDiag.lastError = `Firebase init failed: ${err.message}`;
    throw err;
  }
}

function cleanupListeners() {
  fb?.unsubProgress?.();
  fb?.unsubCourses?.();
  if (fb) {
    fb.unsubProgress = null;
    fb.unsubCourses = null;
  }
}

function attachRealtimeListeners(uid) {
  const { db, mods } = fb;
  const { doc, collection, onSnapshot } = mods.fsMod;

  const progressRef = doc(db, "users", uid, "meta", "progress");
  fb.unsubProgress = onSnapshot(
    progressRef,
    (snap) => {
      syncDiag.lastSyncAt = Date.now();
      syncDiag.lastError = null;
      if (snap.exists()) {
        onSyncCallback?.onRemoteProgress?.(snap.data());
      } else {
        onSyncCallback?.onRemoteEmptyProgress?.();
      }
    },
    (err) => {
      syncDiag.lastError = `Progress sync error: ${err.message}`;
      onSyncCallback?.onSyncError?.(err);
    }
  );

  const coursesRef = collection(db, "users", uid, "courses");
  fb.unsubCourses = onSnapshot(
    coursesRef,
    (querySnap) => {
      syncDiag.lastSyncAt = Date.now();
      syncDiag.lastError = null;
      const remoteCourses = {};
      querySnap.forEach((d) => {
        remoteCourses[d.id] = d.data();
      });
      syncDiag.cloudCourseIds = Object.keys(remoteCourses);
      onSyncCallback?.onRemoteCourses?.(remoteCourses);
    },
    (err) => {
      syncDiag.lastError = `Courses sync error: ${err.message}`;
      onSyncCallback?.onSyncError?.(err);
    }
  );
}

export async function signInEmail(email, password) {
  const cleanEmail = (email || "").trim();
  const cleanPw = (password || "").trim();
  if (!cleanEmail || !cleanPw) {
    throw new Error("Please enter both an email address and a password.");
  }
  const cfg = getSavedFirebaseConfig();
  if (!cfg?.apiKey || !cfg?.projectId) {
    throw new Error("Firebase configuration is missing. Please save your config below or check js/firebase-config.js.");
  }
  if (!fb) {
    await initFirebaseSync(onSyncCallback);
  }
  if (!fb?.mods?.authMod) {
    throw new Error("Could not initialize Firebase Auth. Check your network connection.");
  }
  const cred = await fb.mods.authMod.signInWithEmailAndPassword(fb.auth, cleanEmail, cleanPw);
  fb.user = cred.user;
  return cred;
}

export async function signUpEmail(email, password) {
  const cleanEmail = (email || "").trim();
  const cleanPw = (password || "").trim();
  if (!cleanEmail || !cleanPw) {
    throw new Error("Please enter both an email address and a password.");
  }
  const cfg = getSavedFirebaseConfig();
  if (!cfg?.apiKey || !cfg?.projectId) {
    throw new Error("Firebase configuration is missing. Please save your config below or check js/firebase-config.js.");
  }
  if (!fb) {
    await initFirebaseSync(onSyncCallback);
  }
  if (!fb?.mods?.authMod) {
    throw new Error("Could not initialize Firebase Auth. Check your network connection.");
  }
  const cred = await fb.mods.authMod.createUserWithEmailAndPassword(fb.auth, cleanEmail, cleanPw);
  fb.user = cred.user;
  return cred;
}

export async function signOutUser() {
  if (!fb) return;
  cleanupListeners();
  fb.user = null;
  await fb.mods.authMod.signOut(fb.auth);
}

export async function pushProgressCloud(progressObj, replace = false) {
  if (!fb?.user) return;
  try {
    const { doc, setDoc } = fb.mods.fsMod;
    const ref = doc(fb.db, "users", fb.user.uid, "meta", "progress");
    const clean = JSON.parse(JSON.stringify(progressObj));
    await setDoc(ref, clean, { merge: !replace });
    syncDiag.lastSyncAt = Date.now();
    syncDiag.lastError = null;
  } catch (err) {
    syncDiag.lastError = err.message;
    throw err;
  }
}

export async function pushCourseCloud(courseObj) {
  if (!fb?.user) return;
  try {
    const { doc, setDoc } = fb.mods.fsMod;
    const ref = doc(fb.db, "users", fb.user.uid, "courses", courseObj.course.id);
    const clean = JSON.parse(JSON.stringify(courseObj));
    await setDoc(ref, clean);
    if (!syncDiag.cloudCourseIds.includes(courseObj.course.id)) {
      syncDiag.cloudCourseIds.push(courseObj.course.id);
    }
    syncDiag.lastSyncAt = Date.now();
    syncDiag.lastError = null;
  } catch (err) {
    syncDiag.lastError = err.message;
    throw err;
  }
}

export async function deleteCourseCloud(courseId) {
  if (!fb?.user) return;
  try {
    const { doc, deleteDoc } = fb.mods.fsMod;
    const ref = doc(fb.db, "users", fb.user.uid, "courses", courseId);
    await deleteDoc(ref);
    syncDiag.cloudCourseIds = syncDiag.cloudCourseIds.filter((id) => id !== courseId);
    syncDiag.lastSyncAt = Date.now();
    syncDiag.lastError = null;
  } catch (err) {
    syncDiag.lastError = err.message;
    throw err;
  }
}

export async function pullAllCloudOnce() {
  if (!fb?.user) throw new Error("Not signed in.");
  const { doc, collection, getDoc, getDocs } = fb.mods.fsMod;
  const uid = fb.user.uid;
  const [progSnap, coursesSnap] = await Promise.all([
    getDoc(doc(fb.db, "users", uid, "meta", "progress")),
    getDocs(collection(fb.db, "users", uid, "courses"))
  ]);
  const remoteCourses = {};
  coursesSnap.forEach((d) => {
    remoteCourses[d.id] = d.data();
  });
  syncDiag.cloudCourseIds = Object.keys(remoteCourses);
  syncDiag.lastSyncAt = Date.now();
  syncDiag.lastError = null;
  return {
    progress: progSnap.exists() ? progSnap.data() : null,
    courses: remoteCourses
  };
}
