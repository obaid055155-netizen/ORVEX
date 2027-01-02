package com.orvex.app.feature.settings

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    onBack: () -> Unit,
    onBackup: () -> Unit,
    onRestore: () -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("الإعدادات والنسخ الاحتياطي") },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("عودة")
                    }
                }
            )
        }
    ) { paddingVals ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(paddingVals)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("إدارة المنشأة والنسخ الاحتياطي المشفر", style = MaterialTheme.typography.titleMedium)
            
            Button(onClick = onBackup, modifier = Modifier.fillMaxWidth()) {
                Text("إنشاء نسخة احتياطية مشفرة")
            }

            Button(onClick = onRestore, modifier = Modifier.fillMaxWidth()) {
                Text("استعادة النسخة الاحتياطية")
            }
        }
    }
}
