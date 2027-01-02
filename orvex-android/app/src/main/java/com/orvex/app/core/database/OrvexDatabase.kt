package com.orvex.app.core.database

import androidx.room.Database
import androidx.room.RoomDatabase
import com.orvex.app.core.model.*

@Database(
    entities = [
        TenantEntity::class,
        PartyEntity::class,
        ItemEntity::class,
        DocumentEntity::class,
        OutboxEntity::class
    ],
    version = 1,
    exportSchema = true
)
abstract class OrvexDatabase : RoomDatabase() {
    // Daos will be added here
    companion object {
        const val DATABASE_NAME = "orvex_enterprise.db"
    }
}
