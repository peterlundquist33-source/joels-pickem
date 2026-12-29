/* Sign-up page logic for The Handicapper — split out of the login page
 * (index.html/app.js) into its own page (2026-12-29, Peter's call: a clean
 * "No account yet? Sign up here" link instead of one combined form). See
 * auth-shared.js for the two bits of glue both pages share (error messages,
 * the roster-doc upsert).
 */
firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();

auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch((err) => {
  console.error('Could not set LOCAL auth persistence:', err);
});

const emailEl = document.getElementById('email');
const passwordEl = document.getElementById('password');
const nameEl = document.getElementById('display-name');
const statusEl = document.getElementById('status');
const authForm = document.getElementById('auth-form');
const loggedIn = document.getElementById('logged-in');
const whoEl = document.getElementById('who');

function setStatus(msg, isError) {
  statusEl.textContent = msg || '';
  statusEl.classList.toggle('error', !!isError);
}

document.getElementById('signup-btn').addEventListener('click', async () => {
  const email = emailEl.value.trim();
  const password = passwordEl.value;
  const displayName = nameEl.value.trim();
  if (!email || !password) {
    setStatus('Email and password are required.', true);
    return;
  }
  setStatus('Signing up…');
  try {
    const cred = await auth.createUserWithEmailAndPassword(email, password);
    if (displayName) {
      await cred.user.updateProfile({ displayName });
    }
    await ensureUserDoc(db, cred.user);
    setStatus('');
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
