package com.orvex.app.feature.parties

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PartiesScreen(
    partyType: String, // "customer" or "supplier"
    onBack: () -> Unit,
    onAddParty: () -> Unit
) {
    val title = if (partyType == "customer") "إدارة العملاء" else "إدارة الموردين"
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title) },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("عودة")
                    }
                }
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = onAddParty) {
                Text(if (partyType == "customer") "+ عميل" else "+ مورد")
            }
        }
    ) { paddingVals ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(paddingVals)
                .padding(16.dp)
        ) {
            Text("قائمة الأطراف المسجلة وأرصدتها", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(8.dp))
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("الاسم: مؤسسة الأفق التجارية")
                    Text("رقم الجوال: 0500000000", style = MaterialTheme.typography.bodyMedium)
                    Text("الرصيد: 1,250.00 ر.س", style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}
