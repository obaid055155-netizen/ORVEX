package com.orvex.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.math.BigDecimal
import java.math.RoundingMode

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val database = OrvexDatabase.get(this)
        setContent {
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                MaterialTheme {
                    OrvexApp(database.customerDao(), database.productDao())
                }
            }
        }
    }
}

private enum class AppTab { HOME, CUSTOMERS, PRODUCTS }

@Composable
private fun OrvexApp(customerDao: CustomerDao, productDao: ProductDao) {
    var tab by remember { mutableStateOf(AppTab.HOME) }
    val customers by customerDao.observeAll().collectAsState(initial = emptyList())
    val products by productDao.observeAll().collectAsState(initial = emptyList())
    Scaffold { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("ORVEX | أورفكس", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text("إدارة أعمالك وحساباتك", style = MaterialTheme.typography.bodyMedium)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                TabButton("الرئيسية", tab == AppTab.HOME) { tab = AppTab.HOME }
                TabButton("العملاء", tab == AppTab.CUSTOMERS) { tab = AppTab.CUSTOMERS }
                TabButton("المنتجات", tab == AppTab.PRODUCTS) { tab = AppTab.PRODUCTS }
            }
            when (tab) {
                AppTab.HOME -> Dashboard(customers.size, products.size)
                AppTab.CUSTOMERS -> CustomersScreen(customers, customerDao)
                AppTab.PRODUCTS -> ProductsScreen(products, productDao)
            }
        }
    }
}

@Composable
private fun TabButton(label: String, selected: Boolean, onClick: () -> Unit) {
    if (selected) Button(onClick = onClick) { Text(label) } else TextButton(onClick = onClick) { Text(label) }
}

@Composable
private fun Dashboard(customerCount: Int, productCount: Int) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("لوحة العمل", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
            SummaryCard("العملاء", customerCount.toString(), Modifier.weight(1f))
            SummaryCard("المنتجات", productCount.toString(), Modifier.weight(1f))
        }
        Text("هذه النسخة بداية وظيفية. الوحدات المحاسبية ستضاف بعد تثبيت نموذج البيانات واختبار سلامته.")
    }
}

@Composable
private fun SummaryCard(title: String, value: String, modifier: Modifier = Modifier) {
    Card(modifier = modifier, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
        Column(Modifier.padding(14.dp)) {
            Text(title)
            Text(value, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun CustomersScreen(customers: List<CustomerEntity>, dao: CustomerDao) {
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxSize()) {
        Text("العملاء", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        OutlinedTextField(name, { name = it }, label = { Text("اسم العميل") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(phone, { phone = it }, label = { Text("رقم الهاتف") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
        Button(onClick = {
            val cleanName = name.trim()
            if (cleanName.isNotEmpty()) scope.launch {
                withContext(Dispatchers.IO) { dao.insert(CustomerEntity(name = cleanName, phone = phone.trim())) }
                name = ""; phone = ""
            }
        }, enabled = name.isNotBlank(), modifier = Modifier.fillMaxWidth()) { Text("إضافة عميل") }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(customers, key = { it.id }) { customer ->
                Card {
                    Row(Modifier.fillMaxWidth().padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(customer.name, fontWeight = FontWeight.SemiBold)
                            if (customer.phone.isNotBlank()) Text(customer.phone, style = MaterialTheme.typography.bodySmall)
                        }
                        TextButton(onClick = { scope.launch(Dispatchers.IO) { dao.deleteById(customer.id) } }) { Text("حذف") }
                    }
                }
            }
        }
    }
}

@Composable
private fun ProductsScreen(products: List<ProductEntity>, dao: ProductDao) {
    var name by remember { mutableStateOf("") }
    var sku by remember { mutableStateOf("") }
    var price by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val parsedMinor = remember(price) {
        runCatching { BigDecimal(price.trim()).movePointRight(2).setScale(0, RoundingMode.HALF_UP).longValueExact() }.getOrNull()
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxSize()) {
        Text("المنتجات", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        OutlinedTextField(name, { name = it }, label = { Text("اسم المنتج") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(sku, { sku = it }, label = { Text("رمز الصنف") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(price, { price = it }, label = { Text("سعر البيع") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
        Button(onClick = {
            val cleanName = name.trim()
            val minor = parsedMinor
            if (cleanName.isNotEmpty() && minor != null && minor >= 0) scope.launch {
                withContext(Dispatchers.IO) {
                    dao.insert(ProductEntity(name = cleanName, sku = sku.trim(), salePriceMinor = minor))
                }
                name = ""; sku = ""; price = ""
            }
        }, enabled = name.isNotBlank() && parsedMinor != null && parsedMinor >= 0, modifier = Modifier.fillMaxWidth()) {
            Text("إضافة منتج")
        }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(products, key = { it.id }) { product ->
                Card {
                    Row(Modifier.fillMaxWidth().padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(product.name, fontWeight = FontWeight.SemiBold)
                            Text("السعر: ${BigDecimal.valueOf(product.salePriceMinor, 2).toPlainString()}", style = MaterialTheme.typography.bodySmall)
                        }
                        TextButton(onClick = { scope.launch(Dispatchers.IO) { dao.deleteById(product.id) } }) { Text("حذف") }
                    }
                }
            }
        }
    }
}

@Preview(showBackground = true, locale = "ar")
@Composable
private fun OrvexTitlePreview() {
    MaterialTheme {
        Column(Modifier.padding(16.dp)) {
            Text("ORVEX | أورفكس", style = MaterialTheme.typography.headlineSmall)
            Spacer(Modifier.height(8.dp))
            Text("لوحة العمل")
        }
    }
}
