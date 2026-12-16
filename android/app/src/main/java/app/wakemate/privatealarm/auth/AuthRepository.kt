package app.wakemate.privatealarm.auth

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import kotlinx.coroutines.tasks.await

/** Email/password sign-in for a pre-provisioned private account. No public sign-up. */
class AuthRepository(private val auth: FirebaseAuth = FirebaseAuth.getInstance()) {

    val currentUser: FirebaseUser? get() = auth.currentUser

    suspend fun signIn(email: String, password: String): FirebaseUser {
        val result = auth.signInWithEmailAndPassword(email.trim(), password).await()
        return result.user ?: throw IllegalStateException("Sign-in returned no user.")
    }

    suspend fun resetPassword(email: String) {
        auth.sendPasswordResetEmail(email.trim()).await()
    }

    /** Signing out clears local authority: nothing re-arms automatically afterwards. */
    suspend fun signOut() {
        auth.signOut()
    }

    suspend fun isApproved(): Boolean {
        val user = auth.currentUser ?: return false
        val token = user.getIdTokenResult(true).await()
        return token.claims["approved"] == true
    }

    suspend fun role(): String? {
        val user = auth.currentUser ?: return null
        val token = user.getIdTokenResult(true).await()
        return token.claims["role"] as? String
    }
}
