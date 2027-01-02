package com.orvex.app.feature.dashboard

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DashboardScreen(
    tenantName: String,
    onNavigateToSales: () -> Unit,
    onNavigateToInventory: () -> Unit,
    onNavigateToCustomers: () -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("لوحة العمل — $tenantName") }
            )
        }
    ) { paddingVals ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(paddingVals)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Card(
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("مرحباً بك في أورفكس (Android Native)", style = MaterialTheme.typography.titleMedium)
                    Spacer(modifier = Modifier.height(4.dp))
                    Text("النظام يعمل بكفاءة ودون إنترنت عبر قاعدة بيانات Room المحلية.", style = MaterialTheme.typography.bodyMedium)
                }
            }

            Button(
                onClick = onNavigateToSales,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("فواتير المبيعات")
            }

            Button(
                onClick = onNavigateToInventory,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("المخزون والمنتجات")
            }

            Button(
                onClick = onNavigateToCustomers,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("العملاء والديون")
            }
        }
    }
}
