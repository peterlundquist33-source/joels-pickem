/* Login page logic for The Handicapper. Sign-up lives on its own page
 * (signup.html/signup.js) — see auth-shared.js for the two bits of glue
 * both pages share (error messages, the roster-doc upsert).
 *
 * Google Sign-In note: the client code below is fully wired and confirmed
 * enabled (Peter turned it on 2026-12-29).
 */
firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();

// Stay signed in across visits/tabs rather than relying on the SDK default.
auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch((err) => {
  console.error('Could not set LOCAL auth persistence:', err);
});

const emailEl = document.getElementById('email');
const passwordEl = document.getElementById('password');
const statusEl = document.getElementById('status');
const authForm = document.getElementById('auth-form');
const loggedIn = document.getElementById('logged-in');
const whoEl = document.getElementById('who');

function setStatus(msg, isError) {
  statusEl.textContent = msg || '';
  statusEl.classList.toggle('error', !!isError);
}

document.getElementById('login-btn').addEventListener('click', async () => {
  const email = emailEl.value.trim();
  const password = passwordEl.value;
  if (!email || !password) {
    setStatus('Email and password are required.', true);
    return;
  }
  setStatus('Logging in…');
  try {
    await auth.signInWithEmailAndPassword(email, password);
    setStatus('');
  } catch (err) {
    setStatus(friendlyAuthError(err), true);
  }
});

document.getElementById('forgot-btn').addEventListener('click', async () => {
  const email = emailEl.value.trim();
  if (!email) {
    setStatus('Enter your email above first, then click "Forgot password?".', true);
    return;
  }
  setStatus('Sending password reset email…');
  try {
    await auth.sendPasswordResetEmail(email);
    setStatus(`Password reset email sent to ${email} — check your inbox.`);
  } catch (err) {
    setStatus(friendlyAuthError(err), true);
  }
});

document.getElementById('google-btn').addEventListener('click', async () => {
  setStatus('Opening Google sign-in…');
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    const cred = await auth.signInWithPopup(provider);
    await ensureUserDoc(db, cred.user);
    setStatus('');
  } catch (err) {
    const msg = friendlyAuthError(err);
    if (msg) setStatus(msg, true); else setStatus('');
  }
});

document.getElementById('logout-btn').addEventListener('click', () => auth.signOut());

auth.onAuthStateChanged((user) => {
  if (user) {
    authForm.hidden = true;
    loggedIn.hidden = false;
    whoEl.textContent = user.displayName ? `${user.displayName} (${user.email})` : user.email;
  } else {
    authForm.hidden = false;
    loggedIn.hidden = true;
    emailEl.value = '';
    passwordEl.value = '';
  }
});
