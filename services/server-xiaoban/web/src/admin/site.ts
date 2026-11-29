export const adminHostname = window.location.hostname.toLowerCase().replace(/\.$/, '')
export const isManagerHost = adminHostname === 'manager.xiangban.xyz'
export const showWallpaperAdmin = !isManagerHost
export const showProductAdmin = adminHostname !== 'wallpaper.xiangban.xyz'
export const adminNavigationPath = '/admin/navigation'
export const adminHome = isManagerHost ? adminNavigationPath : '/admin/overview'
export const adminTitle = isManagerHost ? '小伴管理后台' : showProductAdmin ? '小伴控制台' : '小伴壁纸后台'
