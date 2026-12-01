use std::{env, path::PathBuf};

#[derive(Clone, Debug)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub data_dir: PathBuf,
    pub web_dir: PathBuf,
    pub public_base_url: String,
    pub wildcard_domain: Option<String>,
    pub portal_url: String,
    pub account_issuer: String,
    pub account_jwks_url: String,
    pub account_client_id: String,
    pub account_extra_clients: Vec<String>,
    pub cookie_secret: Option<String>,
    pub apk_template_path: Option<PathBuf>,
    pub cors_origins: Vec<String>,
}

impl Config {
    pub fn from_env() -> Self {
        let host = env_str("WORKS_CLOUD_HOST").unwrap_or_else(|| "0.0.0.0".into());
        let port = env_str("WORKS_CLOUD_PORT")
            .and_then(|v| v.parse().ok())
            .unwrap_or(55025);
        let data_dir = PathBuf::from(
            env_str("WORKS_CLOUD_DATA_DIR").unwrap_or_else(|| "./works_cloud_data".into()),
        );
        let web_dir = PathBuf::from(
            env_str("WORKS_CLOUD_WEB_DIR").unwrap_or_else(|| "./web/dist".into()),
        );
        let public_base_url = env_str("WORKS_CLOUD_PUBLIC_BASE_URL")
            .unwrap_or_else(|| format!("http://127.0.0.1:{port}"))
            .trim_end_matches('/')
            .to_string();
        let wildcard_domain = env_str("WORKS_CLOUD_WILDCARD_DOMAIN")
            .map(|d| d.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|d| !d.is_empty());
        let portal_url = env_str("WORKS_CLOUD_PORTAL_URL")
            .unwrap_or_else(|| "https://xiaban.xyz".into())
            .trim_end_matches('/')
            .to_string();

        let account_issuer = env_str("WORKS_CLOUD_ACCOUNT_ISSUER")
            .unwrap_or_else(|| "https://account.xiangban.xyz".into())
            .trim_end_matches('/')
            .to_string();
        let account_jwks_url = env_str("WORKS_CLOUD_ACCOUNT_JWKS_URL")
            .unwrap_or_else(|| format!("{account_issuer}/.well-known/jwks.json"));
        let account_client_id = env_str("WORKS_CLOUD_ACCOUNT_CLIENT_ID")
            .unwrap_or_else(|| "xiaban-web".into());
        let account_extra_clients = env_list("WORKS_CLOUD_ACCOUNT_EXTRA_CLIENTS");

        let cookie_secret = env_str("WORKS_CLOUD_COOKIE_SECRET").filter(|s| s.len() >= 16);
        let apk_template_path = env_str("WORKS_CLOUD_APK_TEMPLATE_PATH").map(PathBuf::from);
        let cors_origins = env_list("WORKS_CLOUD_CORS_ORIGINS");

        Self {
            host,
            port,
            data_dir,
            web_dir,
            public_base_url,
            wildcard_domain,
            portal_url,
            account_issuer,
            account_jwks_url,
            account_client_id,
            account_extra_clients,
            cookie_secret,
            apk_template_path,
            cors_origins,
        }
    }

    /// 根据是否配置通配子域生成对外分享链接。
    pub fn work_share_url(&self, slug: &str) -> String {
        if let Some(domain) = &self.wildcard_domain {
            let scheme = if self.public_base_url.starts_with("http://") {
                "http"
            } else {
                "https"
            };
            format!("{scheme}://{slug}.{domain}")
        } else {
            format!("{}/w/{slug}/", self.public_base_url)
        }
    }
}

fn env_str(key: &str) -> Option<String> {
    env::var(key).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn env_list(key: &str) -> Vec<String> {
    env_str(key)
        .map(|raw| {
            raw.split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}
