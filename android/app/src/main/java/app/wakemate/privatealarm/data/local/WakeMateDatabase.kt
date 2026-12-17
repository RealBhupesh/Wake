package app.wakemate.privatealarm.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(entities = [AttemptEntity::class, AckEventEntity::class], version = 2, exportSchema = false)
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
                ).addMigrations(object : androidx.room.migration.Migration(1, 2) {
                    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                        db.execSQL("ALTER TABLE attempts ADD COLUMN pairId TEXT")
                        db.execSQL("ALTER TABLE attempts ADD COLUMN registrationEpoch INTEGER")
                        db.execSQL("ALTER TABLE ack_events ADD COLUMN reason TEXT")
                        db.execSQL("ALTER TABLE ack_events ADD COLUMN deviceId TEXT")
                    }
                }).build().also { instance = it }
            }
    }
}
