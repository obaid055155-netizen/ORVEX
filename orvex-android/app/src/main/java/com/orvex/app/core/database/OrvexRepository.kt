package com.orvex.app.core.database

import com.orvex.app.core.model.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class OrvexRepository(private val dao: OrvexDao) {

    suspend fun getTenant(tenantId: String): TenantEntity? = withContext(Dispatchers.IO) {
        dao.getTenant(tenantId)
    }

    suspend fun getCustomers(tenantId: String): List<PartyEntity> = withContext(Dispatchers.IO) {
        dao.getParties(tenantId, "customer")
    }

    suspend fun getSuppliers(tenantId: String): List<PartyEntity> = withContext(Dispatchers.IO) {
        dao.getParties(tenantId, "supplier")
    }

    suspend fun getItems(tenantId: String): List<ItemEntity> = withContext(Dispatchers.IO) {
        dao.getItems(tenantId)
    }

    suspend fun getDocuments(tenantId: String): List<DocumentEntity> = withContext(Dispatchers.IO) {
        dao.getDocuments(tenantId)
    }

    suspend fun saveDocument(doc: DocumentEntity, outbox: OutboxEntity?) = withContext(Dispatchers.IO) {
        dao.insertDocument(doc)
        if (outbox != null) {
            dao.insertOutbox(outbox)
        }
    }
}
