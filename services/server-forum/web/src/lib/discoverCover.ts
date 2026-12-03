const ratios = new Map<string, number>()
export function discoverCoverRatio(width: number, height: number): number {
  return width > 0 && height > 0 ? Math.min(4 / 3, Math.max(3 / 4, width / height)) : 3 / 4
}
export function cachedDiscoverRatio(url: string): number | undefined { return ratios.get(url) }
export function cacheDiscoverRatio(url: string, width: number, height: number): number {
  const ratio = discoverCoverRatio(width, height)
  ratios.set(url, ratio)
  return ratio
}
