/* Shared between index.html (login) and signup.html — the two small pieces
 * of auth glue that must stay identical across both pages so they can't
 * drift out of sync: the human-readable error-message mapping, and the
 * public roster-doc upsert. Loaded as a plain classic script (not a module,
 * matching app.js/signup.js/site.js) before each page's own small script. */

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

async function ensureUserDoc(db, user) {
  // Minimal public roster doc: just a display name, keyed by uid. Lets a
  // leaderboard show names without exposing anyone's email. merge:true so
  // this is safe to call on every sign-in, not just signup.
  await db.collection('handicapperUsers').doc(user.uid).set({
    displayName: user.displayName || user.email.split('@')[0],
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  }, { merge: true });
}
