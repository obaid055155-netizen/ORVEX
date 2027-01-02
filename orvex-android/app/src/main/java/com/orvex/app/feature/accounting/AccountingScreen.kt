package com.orvex.app.feature.accounting

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountingScreen(
    onBack: () -> Unit,
    onNewJournalEntry: () -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("المحاسبة وقيود اليومية") },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("عودة")
                    }
                }
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = onNewJournalEntry) {
                Text("+ قيد")
            }
        }
    ) { paddingVals ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(paddingVals)
                .padding(16.dp)
        ) {
            Text("دليل الحسابات وقيود اليومية المزدوجة", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(8.dp))
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("قيد رقم #JE-2026-001")
                    Text("البيان: إثبات إيجار المعرض الشهري", style = MaterialTheme.typography.bodyMedium)
                    Text("المبلغ: 5,000.00 ر.س (متوازن)", style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}
