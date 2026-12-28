/* Phase 1 login proof-of-concept for Joel's Pick'em League.
 *
 * Deliberately minimal: sign up, log in, log out, show who you are. No pick
 * UI, no scoring, no leaderboard — those are later phases. Firebase Auth
 * (email/password) is real; the security story lives in firestore.rules
 * (published from the combined rules file in the wolves-ticket-draft repo),
 * not in this client code.
 */
firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();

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
    default: return err.message || 'Something went wrong.';
  }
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
    // Minimal public roster doc: just a display name, keyed by uid. Lets a
    // later phase build a leaderboard without exposing anyone's email.
    await db.collection('handicapperUsers').doc(cred.user.uid).set({
      displayName: displayName || email.split('@')[0],
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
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
