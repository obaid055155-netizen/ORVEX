package com.orvex.app.feature.inventory

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InventoryScreen(
    onBack: () -> Unit,
    onAddItem: () -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("إدارة المخزون والمنتجات") },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("عودة")
                    }
                }
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = onAddItem) {
                Text("+ صنف")
            }
        }
    ) { paddingVals ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(paddingVals)
                .padding(16.dp)
        ) {
            Text("قائمة الأصناف والمخزون المتاح", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(8.dp))
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("اسم الصنف: مياه معدنية 330 مل")
                    Text("الكمية المتاحة: 120 حبة", style = MaterialTheme.typography.bodyMedium)
                    Text("السعر: 1.50 ر.س", style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}
