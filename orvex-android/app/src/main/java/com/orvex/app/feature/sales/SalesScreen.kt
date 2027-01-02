package com.orvex.app.feature.sales

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SalesScreen(
    onBack: () -> Unit,
    onNewSale: () -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("فواتير المبيعات") },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("عودة")
                    }
                }
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = onNewSale) {
                Text("+ بيع")
            }
        }
    ) { paddingVals ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(paddingVals)
                .padding(16.dp)
        ) {
            Text("قائمة فواتير المبيعات النقدية والآجلة", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(8.dp))
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("فاتورة رقم #INV-001")
                    Text("العميل: عميل نقدي عام", style = MaterialTheme.typography.bodyMedium)
                    Text("الإجمالي: 150.00 ر.س", style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}
