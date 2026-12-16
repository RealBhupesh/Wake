package app.wakemate.privatealarm.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(entities = [AttemptEntity::class, AckEventEntity::class], version = 1, exportSchema = false)
abstract class WakeMateDatabase : RoomDatabase() {

    abstract fun dao(): WakeMateDao

    companion object {
        @Volatile private var instance: WakeMateDatabase? = null

        fun get(context: Context): WakeMateDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    WakeMateDatabase::class.java,
                    "wakemate.db",
                ).build().also { instance = it }
            }
    }
}
