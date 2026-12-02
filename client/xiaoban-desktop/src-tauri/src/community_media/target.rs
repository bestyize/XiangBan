pub(crate) const DOWNLOAD_TOOL: &str = "community_download_video";
pub(crate) const BILIBILI_HTTP_567: &str = "bilibili_http_567";

pub(crate) fn media_url(input: &str) -> Result<url::Url, String> {
    let mut url = url::Url::parse(input.trim()).map_err(|_| "请提供有效的视频链接")?;
    if !matches!(url.scheme(), "https" | "http") || url.domain().is_none()
        || url.host_str().is_some_and(|host| host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost"))
        || !url.username().is_empty() || url.password().is_some() {
        return Err("请提供公开网站的 HTTP 或 HTTPS 视频链接".into());
    }
    if matches!(url.host_str(), Some("www.bilibili.com" | "bilibili.com" | "m.bilibili.com"))
        && url.port().is_none()
    {
        let segments: Vec<_> = url.path().trim_end_matches('/').split('/').skip(1).collect();
        let id = match segments.as_slice() {
            ["video", id] | ["zh-Hans" | "zh-Hant" | "en", "video", id] => Some(*id),
            _ => None,
        };
        if let Some(id) = id.filter(|id| {
            id.strip_prefix("BV").is_some_and(|suffix| {
                suffix.len() == 10 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
            }) || id.strip_prefix("av").is_some_and(|suffix| {
                !suffix.is_empty() && suffix.bytes().all(|byte| byte.is_ascii_digit())
            })
        }) {
            let path = format!("/video/{id}/");
            let selectors: Vec<_> = url.query_pairs()
                .filter(|(key, _)| matches!(key.as_ref(), "p" | "t"))
                .map(|(key, value)| (key.into_owned(), value.into_owned())).collect();
            url.set_host(Some("www.bilibili.com")).map_err(|_| "无效的 B 站链接")?;
            url.set_path(&path);
            url.set_query(None);
            url.set_fragment(None);
            if !selectors.is_empty() { url.query_pairs_mut().extend_pairs(selectors); }
        }
    }
    Ok(url)
}

pub(crate) fn bilibili_target(input: &str) -> Option<url::Url> {
    let url = media_url(input).ok()?;
    (url.host_str() == Some("www.bilibili.com") && url.port().is_none()
        && url.path().starts_with("/video/")).then_some(url)
}
