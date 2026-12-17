package app.wakemate.privatealarm.auth

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import kotlinx.coroutines.tasks.await

/** Email/password sign-in for a pre-provisioned private account. No public sign-up. */
class AuthRepository(private val auth: FirebaseAuth? = runCatching { FirebaseAuth.getInstance() }.getOrNull()) {

    val configured get() = auth != null
    val currentUser: FirebaseUser? get() = auth?.currentUser

    suspend fun signIn(email: String, password: String): FirebaseUser {
        val result = checkNotNull(auth).signInWithEmailAndPassword(email.trim(), password).await()
        return result.user ?: throw IllegalStateException("Sign-in returned no user.")
    }

    suspend fun resetPassword(email: String) {
        checkNotNull(auth).sendPasswordResetEmail(email.trim()).await()
    }

    /** Signing out clears local authority: nothing re-arms automatically afterwards. */
    suspend fun signOut() {
        auth?.signOut()
    }

    suspend fun isApproved(forceRefresh: Boolean = false): Boolean {
        val user = currentUser ?: return false
        val claims = user.getIdToken(forceRefresh).await().claims
        return claims["approved"] == true && claims["role"] == "receiver"
    }
}
