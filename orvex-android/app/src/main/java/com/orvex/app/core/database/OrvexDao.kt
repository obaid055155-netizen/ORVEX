package com.orvex.app.core.database

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import com.orvex.app.core.model.*

@Dao
interface OrvexDao {
    @Query("SELECT * FROM tenants WHERE id = :tenantId")
    suspend fun getTenant(tenantId: String): TenantEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertTenant(tenant: TenantEntity)

    @Query("SELECT * FROM parties WHERE tenantId = :tenantId AND type = :type")
    suspend fun getParties(tenantId: String, type: String): List<PartyEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertParty(party: PartyEntity)

    @Query("SELECT * FROM items WHERE tenantId = :tenantId")
    suspend fun getItems(tenantId: String): List<ItemEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertItem(item: ItemEntity)

    @Query("SELECT * FROM documents WHERE tenantId = :tenantId ORDER BY updatedAt DESC")
    suspend fun getDocuments(tenantId: String): List<DocumentEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertDocument(doc: DocumentEntity)

    @Query("SELECT * FROM outbox_sync WHERE tenantId = :tenantId ORDER BY createdAt ASC")
    suspend fun getPendingOutbox(tenantId: String): List<OutboxEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertOutbox(outbox: OutboxEntity)

    @Query("DELETE FROM outbox_sync WHERE id = :id")
    suspend fun deleteOutbox(id: String)
}
