package com.orvex.app

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "customers")
data class CustomerEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val name: String,
    val phone: String,
    val openingBalanceMinor: Long = 0,
    val createdAt: Long = System.currentTimeMillis()
)

@Entity(tableName = "products")
data class ProductEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val name: String,
    val sku: String,
    val salePriceMinor: Long,
    val quantityMilli: Long = 0,
    val createdAt: Long = System.currentTimeMillis()
)

@Dao
interface CustomerDao {
    @Query("SELECT * FROM customers ORDER BY id DESC")
    fun observeAll(): Flow<List<CustomerEntity>>
    @Query("SELECT COUNT(*) FROM customers")
    fun observeCount(): Flow<Int>
    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(customer: CustomerEntity)
    @Query("DELETE FROM customers WHERE id = :id")
    suspend fun deleteById(id: Long)
}

@Dao
interface ProductDao {
    @Query("SELECT * FROM products ORDER BY id DESC")
    fun observeAll(): Flow<List<ProductEntity>>
    @Query("SELECT COUNT(*) FROM products")
    fun observeCount(): Flow<Int>
    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(product: ProductEntity)
    @Query("DELETE FROM products WHERE id = :id")
    suspend fun deleteById(id: Long)
}

@Database(entities = [CustomerEntity::class, ProductEntity::class], version = 1, exportSchema = true)
abstract class OrvexDatabase : RoomDatabase() {
    abstract fun customerDao(): CustomerDao
    abstract fun productDao(): ProductDao

    companion object {
        @Volatile private var instance: OrvexDatabase? = null
        fun get(context: Context): OrvexDatabase = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(
                context.applicationContext, OrvexDatabase::class.java, "orvex_local.db"
            ).build().also { instance = it }
        }
    }
}
