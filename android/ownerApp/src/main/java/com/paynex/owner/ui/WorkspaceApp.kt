package com.paynex.owner.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.paynex.owner.ui.screens.AuthScreen
import com.paynex.owner.ui.screens.ModuleScreen
import com.paynex.owner.ui.screens.SettingsScreen

private const val MODULES_ROUTE = "modules"

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceApp(viewModel: WorkspaceViewModel) {
    val state by viewModel.state.collectAsState()
    val navController = rememberNavController()

    if (state.session == null) {
        AuthScreen(state = state, viewModel = viewModel)
        return
    }

    val current = navController.currentBackStackEntryAsStateRoute()
    Scaffold(
        containerColor = PaynexColors.Canvas,
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("PAYNEX Premium Workspace", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PaynexColors.Ink)
                        Text(
                            state.session?.ownerEmail?.ifBlank { "owner session" } ?: "owner session",
                            fontSize = 10.sp, color = PaynexColors.Muted,
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = PaynexColors.PanelDeep),
            )
        },
        bottomBar = {
            NavigationBar(containerColor = PaynexColors.PanelDeep) {
                BottomItem(navController, current, "overview", "Home", Icons.Filled.Home)
                BottomItem(navController, current, MODULES_ROUTE, "Modules", Icons.Filled.Apps)
                BottomItem(navController, current, "upi-collection", "Collect", Icons.Filled.Payments)
                BottomItem(navController, current, "localproof", "Trust", Icons.Filled.VerifiedUser)
                BottomItem(navController, current, "settings", "Account", Icons.Filled.Person)
            }
        },
    ) { padding ->
        NavHost(
            navController = navController,
            startDestination = WorkspaceCatalog.startRoute,
            modifier = Modifier.padding(padding),
        ) {
            composable(MODULES_ROUTE) { ModulesScreen(state, viewModel, navController) }
            composable("settings") { SettingsScreen(state, viewModel) }
            WorkspaceCatalog.routes.forEach { route ->
                composable(route.id) {
                    ModuleScreen(
                        route = route,
                        state = state.modules[route.id],
                        viewModel = viewModel,
                        onOpenModule = { id -> navController.navigate(id) { launchSingleTop = true } },
                    )
                }
            }
        }
    }
}

@Composable
private fun RowScope.BottomItem(navController: NavHostController, current: String?, route: String, label: String, icon: androidx.compose.ui.graphics.vector.ImageVector) {
    NavigationBarItem(
        selected = current == route,
        onClick = { navController.navigate(route) { launchSingleTop = true; popUpTo(WorkspaceCatalog.startRoute) } },
        icon = { Icon(icon, contentDescription = label, tint = if (current == route) PaynexColors.Lime else PaynexColors.Muted) },
        label = { Text(label, fontSize = 10.sp) },
    )
}

@Composable
private fun ModulesScreen(state: UiState, viewModel: WorkspaceViewModel, navController: NavHostController) {
    val results = WorkspaceCatalog.search(state.query)
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Spacer(Modifier.height(10.dp))
        OutlinedTextField(
            value = state.query,
            onValueChange = viewModel::setQuery,
            label = { Text("Search ${WorkspaceCatalog.ROUTE_COUNT} modules") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(10.dp))
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            WorkspaceCatalog.categories.forEach { category ->
                val modules = results.filter { it.category == category }
                if (modules.isNotEmpty()) {
                    item(key = "cat-$category") {
                        Text(
                            "$category · ${modules.size}",
                            fontSize = 11.sp, color = PaynexColors.Lime, fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(top = 6.dp, bottom = 2.dp),
                        )
                    }
                    items(modules, key = { it.id }) { route ->
                        Card(
                            colors = CardDefaults.cardColors(containerColor = PaynexColors.Panel),
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth().clickable {
                                navController.navigate(route.id) { launchSingleTop = true }
                            },
                        ) {
                            Row(Modifier.padding(12.dp)) {
                                Text(route.glyph, fontSize = 16.sp, color = PaynexColors.Lime, modifier = Modifier.padding(end = 10.dp))
                                Column {
                                    Text(route.title, fontSize = 13.sp, color = PaynexColors.Ink)
                                    Text(route.description, fontSize = 11.sp, color = PaynexColors.Muted)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun androidx.navigation.NavHostController.currentBackStackEntryAsStateRoute(): String? {
    val entry by this.currentBackStackEntryAsState()
    return entry?.destination?.route
}
