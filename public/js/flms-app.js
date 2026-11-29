import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  initializeFirestore,
  enableIndexedDbPersistence,
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

import { renderProfile, renderLeads, renderAttendance } from "./flms-ui.js";

const firebaseConfig = {
  apiKey: "AIzaSyA53tf3fw9QWhHvEiS5BKF6NBjEVHMsiEU",
  authDomain: "gen-lang-client-0724026716.firebaseapp.com",
  projectId: "gen-lang-client-0724026716",
  storageBucket: "gen-lang-client-0724026716.firebasestorage.app",
  messagingSenderId: "199823668859",
  appId: "1:199823668859:android:dda90651c15bbe0eb054de"
};
const DATABASE_ID = "ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, {}, DATABASE_ID);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

try {
  enableIndexedDbPersistence(db).catch(() => {});
} catch (e) {}

window.flmsAppState = {
  user: null,
  profile: null,
  leads: [],
  attendance: [],
  unsubs: [],
  db,
  auth
};

const $ = (id) => document.getElementById(id);
const toast = (msg) => {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = "none"; }, 3200);
};

// Tabs
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
    btn.classList.add("active");
    $(btn.dataset.tab).classList.remove("hidden");
  });
});

$("btnGoogleSignIn").addEventListener("click", async () => {
  $("authError").classList.add("hidden");
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === "auth/cancelled-popup-request" || e.code === "auth/popup-closed-by-user") {
      $("authError").textContent = "Sign-in popup was closed. Click 'Sign in with Google' when ready.";
      $("authError").classList.remove("hidden");
      return;
    }
    $("authError").textContent = e.message || "Google Sign-In failed.";
    $("authError").classList.remove("hidden");
  }
});

$("btnSignOut").addEventListener("click", () => signOut(auth));

window.addEventListener("online", () => { $("connPill")?.classList.add("hidden"); });
window.addEventListener("offline", () => {
  const p = $("connPill");
  if (!p) return;
  p.textContent = "Offline · Cached";
  p.classList.remove("hidden");
});

onAuthStateChanged(auth, async (user) => {
  window.flmsAppState.unsubs.forEach(u => u());
  window.flmsAppState.unsubs = [];
  window.flmsAppState.user = user;
  if (!user) {
    $("loginView").classList.remove("hidden");
    $("appView").classList.add("hidden");
    $("userPill").classList.add("hidden");
    $("btnSignOut").classList.add("hidden");
    return;
  }

  const userRef = doc(db, "users", user.uid);
  const userSnap = await getDoc(userRef).catch(() => null);
  const adminDocSnap = await getDoc(doc(db, "admins", user.uid)).catch(() => null);
  let backendAdminProbe = Boolean(adminDocSnap?.exists());
  if (!backendAdminProbe) {
    try { await getDoc(doc(db, "admin_access", "status")); backendAdminProbe = true; } catch (_) {}
  }
  if (!userSnap || !userSnap.exists()) {
    const newProfile = {
      userId: user.uid,
      employeeId: "EMP-" + Math.floor(1000 + Math.random() * 9000),
      name: user.displayName || user.email.split("@")[0],
      email: (user.email || "").toLowerCase(),
      mobile: "9876543210",
      role: backendAdminProbe ? "ADMIN" : "RM",
      designation: backendAdminProbe ? "Corporate Administrator" : "Relationship Manager",
      branchId: "br_mumbai_west",
      branchName: "Mumbai West",
      reportsTo: "Branch Manager",
      status: "ACTIVE",
      monthlyTarget: 20,
      biometricEnabled: false,
      notificationsEnabled: true,
      darkThemeEnabled: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    await setDoc(userRef, newProfile).catch(() => {});
    window.flmsAppState.profile = newProfile;
  } else {
    window.flmsAppState.profile = userSnap.data();
  }
  if (window.flmsAppState.profile?.status === "INACTIVE") {
    $("authError").textContent = "Account deactivated by Administrator.";
    $("authError").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  $("loginView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("userPill").textContent = `${window.flmsAppState.profile.name} · ${window.flmsAppState.profile.role}`;
  $("userPill").classList.remove("hidden");
  $("btnSignOut").classList.remove("hidden");

  renderProfile();
  startStreams(user.uid);
});

function startStreams(uid) {
  const leadsQuery = query(collection(db, "leads"), where("ownerId", "==", uid));
  window.flmsAppState.unsubs.push(onSnapshot(leadsQuery, (snap) => {
    window.flmsAppState.leads = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    renderLeads();
  }));

  const attQuery = query(collection(db, "attendance"), where("userId", "==", uid));
  window.flmsAppState.unsubs.push(onSnapshot(attQuery, (snap) => {
    window.flmsAppState.attendance = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderAttendance();
  }));
}
