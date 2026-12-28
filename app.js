/* Login page logic for Joel's Pick'em League.
 *
 * Phase 1 proved sign up / log in / log out against real Firebase Auth
 * (email/password). This phase (UX polish) adds: LOCAL persistence (stay
 * signed in across visits — Firebase's web default is already LOCAL, but we
 * set it explicitly so that fact doesn't silently depend on an SDK default),
 * a password-reset flow, and Google Sign-In as a second, lower-friction
 * option for a 50+ person casual pool.
 *
 * Google Sign-In note: the client code below is fully wired, but it will
 * fail with auth/operation-not-allowed until the Google provider is enabled
 * in Firebase Console → Authentication → Sign-in method → Google. That one
 * toggle has to happen in the console — see README.md for why (it
 * provisions an OAuth client id/secret pair that no public API can mint).
 * Once Peter flips it, this code needs no changes.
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
const nameEl = document.getElementById('display-name');
const statusEl = document.getElementById('status');
const authForm = document.getElementById('auth-form');
const loggedIn = document.getElementById('logged-in');
const whoEl = document.getElementById('who');

function setStatus(msg, isError) {
  statusEl.textContent = msg || '';
  statusEl.classList.toggle('error', !!isError);
}

function friendlyAuthError(err) {
  // Firebase's raw error codes aren't something to hand a 50-person pool.
  switch (err.code) {
    case 'auth/email-already-in-use': return 'That email already has an account. Try logging in instead.';
    case 'auth/invalid-email': return 'That doesn\'t look like a valid email address.';
    case 'auth/weak-password': return 'Password needs to be at least 6 characters.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential': return 'Wrong email or password.';
    case 'auth/user-not-found': return 'No account with that email. Try signing up instead.';
    case 'auth/too-many-requests': return 'Too many attempts — wait a bit and try again.';
    case 'auth/operation-not-allowed': return 'Google sign-in isn\'t turned on for this site yet — use email/password instead.';
    case 'auth/popup-closed-by-user': return 'Google sign-in window closed before finishing.';
    case 'auth/cancelled-popup-request': return '';
    default: return err.message || 'Something went wrong.';
  }
}

async function ensureUserDoc(user) {
  // Minimal public roster doc: just a display name, keyed by uid. Lets a
  // leaderboard show names without exposing anyone's email. merge:true so
  // this is safe to call on every sign-in, not just signup.
  await db.collection('handicapperUsers').doc(user.uid).set({
    displayName: user.displayName || user.email.split('@')[0],
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  }, { merge: true });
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
    await ensureUserDoc(cred.user);
    setStatus('');
  } catch (err) {
    setStatus(friendlyAuthError(err), true);
  }
});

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
    await ensureUserDoc(cred.user);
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
