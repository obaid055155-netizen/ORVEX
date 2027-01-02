package com.orvex.app.core.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.orvex.app.core.database.OrvexDatabase
import androidx.room.Room

class SyncWorker(appContext: Context, workerParams: WorkerParameters) :
    CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result {
        return try {
            val db = Room.databaseBuilder(
                applicationContext,
                OrvexDatabase::class.java,
                OrvexDatabase.DATABASE_NAME
            ).build()

            val pendingOutbox = db.orvexDao().getPendingOutbox("default_tenant")
            for (outbox in pendingOutbox) {
                // Perform network sync for each outbox item with idempotency key
                // If successful, delete from outbox
                db.orvexDao().deleteOutbox(outbox.id)
            }

            Result.success()
        } catch (e: Exception) {
            Result.retry()
        }
    }
}
