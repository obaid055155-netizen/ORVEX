package com.orvex.app.core.model

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "tenants")
data class TenantEntity(
    @PrimaryKey val id: String,
    val name: String,
    val commercialName: String?,
    val taxNo: String?,
    val currency: String,
    val createdAt: Long
)

@Entity(tableName = "parties")
data class PartyEntity(
    @PrimaryKey val id: String,
    val tenantId: String,
    val type: String, // "customer" or "supplier"
    val name: String,
    val shopName: String?,
    val phone: String?,
    val balance: Long, // Stored as minor currency units (cents/halalas)
    val creditLimit: Long,
    val active: Int,
    val updatedAt: Long
)

@Entity(tableName = "items")
data class ItemEntity(
    @PrimaryKey val id: String,
    val tenantId: String,
    val name: String,
    val barcode: String?,
    val price: Long,
    val cost: Long,
    val stockQty: Double,
    val unitName: String,
    val active: Int,
    val updatedAt: Long
)

@Entity(tableName = "documents")
data class DocumentEntity(
    @PrimaryKey val id: String,
    val tenantId: String,
    val code: String,
    val kind: String, // sale, purchase, receipt, payment, etc.
    val partyId: String?,
    val total: Long,
    val paid: Long,
    val remaining: Long,
    val status: String, // posted, draft, void
    val date: String,
    val updatedAt: Long
)

@Entity(tableName = "outbox_sync")
data class OutboxEntity(
    @PrimaryKey val id: String,
    val tenantId: String,
    val action: String,
    val payloadJson: String,
    val idempotencyKey: String,
    val createdAt: Long,
    val attempts: Int
)
