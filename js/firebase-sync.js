import { DEFAULT_FIREBASE_CONFIG } from "./firebase-config.js";

const CONFIG_STORAGE_KEY = "sf_firebase_config";
const SDK_BASE = "https://www.gstatic.com/firebasejs/13.4.0";

let fb = null; // { app, auth, db, mods, unsubProgress, unsubCourses, user }
let onSyncCallback = null;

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
  if (!fb) return { configured: !!getSavedFirebaseConfig(), user: null };
  return { configured: true, user: fb.user || null };
}

export async function initFirebaseSync(callbacks) {
  onSyncCallback = callbacks;
  const cfg = getSavedFirebaseConfig();
  if (!cfg) return false;

  if (fb) return true;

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
    fb.user = user;
    cleanupListeners();
    if (user) {
      attachRealtimeListeners(user.uid);
    }
    onSyncCallback?.onAuthChange?.(user);
  });

  return true;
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
  fb.unsubProgress = onSnapshot(progressRef, (snap) => {
    if (snap.exists()) {
      onSyncCallback?.onRemoteProgress?.(snap.data());
    } else {
      onSyncCallback?.onRemoteEmptyProgress?.();
    }
  });

  const coursesRef = collection(db, "users", uid, "courses");
  fb.unsubCourses = onSnapshot(coursesRef, (querySnap) => {
    const remoteCourses = {};
    querySnap.forEach((d) => {
      remoteCourses[d.id] = d.data();
    });
    onSyncCallback?.onRemoteCourses?.(remoteCourses);
  });
}

export async function signInEmail(email, password) {
  if (!fb) await initFirebaseSync(onSyncCallback);
  if (!fb) throw new Error("Firebase is not configured yet.");
  const { signInWithEmailAndPassword } = fb.mods.authMod;
  return signInWithEmailAndPassword(fb.auth, email, password);
}

export async function signUpEmail(email, password) {
  if (!fb) await initFirebaseSync(onSyncCallback);
  if (!fb) throw new Error("Firebase is not configured yet.");
  const { createUserWithEmailAndPassword } = fb.mods.authMod;
  return createUserWithEmailAndPassword(fb.auth, email, password);
}

export async function signOutUser() {
  if (!fb) return;
  cleanupListeners();
  await fb.mods.authMod.signOut(fb.auth);
}

export async function pushProgressCloud(progressObj) {
  if (!fb?.user) return;
  const { doc, setDoc } = fb.mods.fsMod;
  const ref = doc(fb.db, "users", fb.user.uid, "meta", "progress");
  await setDoc(ref, progressObj, { merge: false });
}

export async function pushCourseCloud(courseObj) {
  if (!fb?.user) return;
  const { doc, setDoc } = fb.mods.fsMod;
  const ref = doc(fb.db, "users", fb.user.uid, "courses", courseObj.course.id);
  await setDoc(ref, courseObj);
}

export async function deleteCourseCloud(courseId) {
  if (!fb?.user) return;
  const { doc, deleteDoc } = fb.mods.fsMod;
  const ref = doc(fb.db, "users", fb.user.uid, "courses", courseId);
  await deleteDoc(ref);
}
