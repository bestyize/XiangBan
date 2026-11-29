package xyz.xiangban.xiaoban.business.communitynative

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import xyz.xiangban.xiaoban.common.community.MobileGame

@Composable
internal fun OfflineApkSheet(env: CommunityEnv, game: MobileGame, dismiss: () -> Unit, edit: () -> Unit, restore: Boolean = false) {
    val platform = env.platform ?: return
    val exporter = platform.offlineApkExport ?: return
    if (exporter.enabled.collectAsState().value) exporter.Sheet(platform, game, restore, dismiss, edit)
}
